import { expect, it } from 'vitest';
import { asAutomationTasks } from '@/surface/data/automation-commands.js';
it('详情内容只投影真实回执，旧回执缺席保持缺席', () => {
  const task = {
    taskId: 'one',
    name: '资料',
    trigger: { kind: 'interval', every: 1, unit: 'hours' },
  };
  expect(asAutomationTasks([{ task: { ...task, prompt: '核对来源' } }])[0]?.prompt).toBe(
    '核对来源',
  );
  expect(asAutomationTasks([{ task }])[0]).not.toHaveProperty('prompt');
});
