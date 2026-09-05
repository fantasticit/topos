import { expect, it } from 'vitest';
import { documentOf, invalidTask, taskFrom } from '@/task-doc.js';

it('定时任务保留不透明投递目标，不携带平台凭据', () => {
  const fields = {
    name: '任务',
    enabled: false,
    prompt: '摘要',
    approvedMode: 'read-only',
    timeZone: 'Asia/Shanghai',
    trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
    deliveryTarget: 'binding-1',
  };
  const task = taskFrom('t1', fields, {
    fail: invalidTask('t1'),
    defaultTimeZone: 'Asia/Shanghai',
  });
  expect(JSON.parse(documentOf(task)).deliveryTarget).toBe('binding-1');
});
