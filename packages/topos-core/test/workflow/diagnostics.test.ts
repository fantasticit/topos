/**
 * 流程诊断（tasks 8.6）。
 *
 * 这一层的存在理由只有一条：**降级必须换来可见性**。「一份模板坏了就整次发现全废」
 * 要改成「那一份不可用、其余照常」，代价是坏的那份从此不在列表里——若此时没有一条
 * 拿得到、说得清的诊断，就等于退回了当初 `META_KEYS` 报错要防的「静默忽略」。
 *
 * 因此本文件钉的不是"有没有对象产出"，而是三条：**说得出是哪个流程**、
 * **说得出哪一处不对**（未知键的名字这种能直接自救的信息）、**能一次全拿到**。
 */
import { describe, expect, it } from 'vitest';

import {
  WORKFLOW_DIAGNOSTIC_UNKNOWN_CODE,
  formatWorkflowDiagnostics,
  mergeWorkflowDiagnostics,
  toWorkflowDiagnostic,
  type WorkflowDiagnostic,
} from '@/workflow/diagnostics';
import { WorkflowError } from '@/workflow/types';

function diagnostic(overrides: Partial<WorkflowDiagnostic> = {}): WorkflowDiagnostic {
  return {
    code: 'workflow-invalid',
    detail: '流程 review 的 frontmatter 出现未知键 whenToUsee。',
    source: '/ws/workflows/review/WORKFLOW.md',
    workflow: 'review',
    ...overrides,
  };
}

describe('流程诊断', () => {
  it('从 WorkflowError 出来的诊断保留结构化的码与原话——原话里那个拼错的键就是自救信息', () => {
    const error = new WorkflowError(
      'workflow-invalid',
      '流程 review 的 frontmatter 出现未知键 whenToUsee；认识的键：name / description / whenToUse。',
    );

    const result = toWorkflowDiagnostic({
      error,
      source: '/ws/workflows/review/WORKFLOW.md',
      workflow: 'review',
    });

    expect(result.workflow).toBe('review');
    expect(result.code).toBe('workflow-invalid');
    expect(result.source).toBe('/ws/workflows/review/WORKFLOW.md');
    expect(result.detail).toContain('whenToUsee');
  });

  it('不是 WorkflowError 的失败也得有诊断——否则读文件时的意外会变成静默少一个流程', () => {
    const result = toWorkflowDiagnostic({
      error: new Error('EACCES: permission denied'),
      source: '/ws/workflows/deploy/WORKFLOW.md',
      workflow: 'deploy',
    });

    expect(result.code).toBe(WORKFLOW_DIAGNOSTIC_UNKNOWN_CODE);
    expect(result.detail).toContain('EACCES');
  });

  it('抛出来的连 Error 都不是时仍然说得出点什么，detail 不许是空串', () => {
    const result = toWorkflowDiagnostic({
      error: 'boom',
      source: '/ws/workflows/x/WORKFLOW.md',
      workflow: 'x',
    });

    expect(result.code).toBe(WORKFLOW_DIAGNOSTIC_UNKNOWN_CODE);
    expect(result.detail).toContain('boom');

    const empty = toWorkflowDiagnostic({
      error: new Error(''),
      source: '/ws/workflows/y/WORKFLOW.md',
      workflow: 'y',
    });
    expect(empty.detail.trim()).not.toBe('');
  });

  it('诊断是冻的——它要被塞进日志与 doctor 的输出，谁都不该能改一句话', () => {
    const result = toWorkflowDiagnostic({
      error: new WorkflowError('workflow-invalid', '坏了'),
      source: '/ws/workflows/x/WORKFLOW.md',
      workflow: 'x',
    });

    expect(Object.isFrozen(result)).toBe(true);
  });

  it('多来源的诊断能聚合成一张表：按流程名排序，doctor 两次跑给出同一份输出', () => {
    // 输入顺序刻意既不是正序也不是逆序：否则把排序换成 `reverse()` 这种变异照样绿。
    const merged = mergeWorkflowDiagnostics(
      [diagnostic({ workflow: 'deploy' })],
      [diagnostic({ workflow: 'review' }), diagnostic({ workflow: 'audit' })],
    );

    expect(merged.map((item) => item.workflow)).toEqual(['audit', 'deploy', 'review']);
  });

  it('同一条诊断被两个来源报了两遍只留一条，但同一流程的两种毛病都留着', () => {
    const same = diagnostic();
    const another = diagnostic({ code: 'workflow-unknown-marker', detail: '标记 [必须] 不认识。' });

    const merged = mergeWorkflowDiagnostics([same, another], [same]);

    expect(merged).toHaveLength(2);
    expect(merged.map((item) => item.code)).toEqual([
      'workflow-invalid',
      'workflow-unknown-marker',
    ]);
  });

  it('同名流程来自不同文件时不许合并——两份文件是两个毛病', () => {
    const merged = mergeWorkflowDiagnostics([
      diagnostic({ source: '/a/review/WORKFLOW.md' }),
      diagnostic({ source: '/b/review/WORKFLOW.md' }),
    ]);

    expect(merged).toHaveLength(2);
  });

  it('渲染成行：每行都点得出流程名、文件与哪一处不对', () => {
    const lines = formatWorkflowDiagnostics([diagnostic()]);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('review');
    expect(lines[0]).toContain('/ws/workflows/review/WORKFLOW.md');
    expect(lines[0]).toContain('whenToUsee');
  });

  it('没有诊断时渲染出空表——「一切正常」不该被渲染成一句噪音', () => {
    expect(formatWorkflowDiagnostics([])).toEqual([]);
  });
});
