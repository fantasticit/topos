import { expect, it } from 'vitest';
import {
  automationDraftOf,
  automationTaskOf,
  type AutomationTaskFields,
} from '@/surface/model/automation-draft.js';
import { asAutomationTaskFields } from '@/surface/data/automation-commands.js';

const task: AutomationTaskFields = {
  name: '项目检查',
  workspaceId: 'project',
  prompt: '校验项目',
  enabled: false,
  approvedMode: 'read-only',
  networkRead: false,
  timeZone: 'UTC',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'interval', every: 1, unit: 'hours', anchorEpochMs: 0 },
  execution: {
    kind: 'script',
    script: { runtime: 'sh', path: 'scripts/check.sh', args: ['two words'], timeoutMs: 10000 },
  },
  precheck: { runtime: 'node', path: 'scripts/precheck.js', args: [], timeoutMs: 2000 },
  binding: { kind: 'existing', sessionId: 'original' },
};
it('普通编辑和回执解码保留脚本、前检与原任务绑定', () => {
  const decoded = asAutomationTaskFields(task)!;
  expect(decoded.execution).toEqual(task.execution);
  const saved = automationTaskOf({ ...automationDraftOf(decoded), name: '更新项目检查' }, 0)!;
  expect(saved.execution).toEqual(task.execution);
  expect(saved.precheck).toEqual(task.precheck);
  expect(saved.binding).toEqual(task.binding);
  expect(saved.enabled).toBe(false);
});
it('不允许通过编辑器写入越界脚本路径', () => {
  const draft = automationDraftOf(task);
  const invalid = {
    ...task.execution!,
    script: { ...task.execution!.script, path: '../escape.sh' },
  };
  expect(asAutomationTaskFields({ ...task, execution: invalid })).toBeNull();
  expect(automationTaskOf({ ...draft, execution: invalid }, 0)).toBeNull();
});

it('脚本与已有任务绑定必须显式归属工作区', () => {
  expect(automationTaskOf({ ...automationDraftOf(task), workspaceId: '' }, 0)).toBeNull();
});
