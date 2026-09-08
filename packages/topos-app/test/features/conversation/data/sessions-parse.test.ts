import { expect, it } from 'vitest';
import { asSessions } from '@/features/conversation/data/sessions-parse.js';

it('保留明确的外部任务元数据，不把历史对话变成固定引擎或接受字符串授权', () => {
  const rows = asSessions([
    { sessionId: 'parent', workspaceId: 'workspace', hasExternalTasks: true },
    { sessionId: 'native', workspaceId: 'workspace', hasExternalTasks: 'true' },
  ]);
  expect(rows[0]?.hasExternalTasks).toBe(true);
  expect(rows[0]?.engine).toBeUndefined();
  expect(rows[1]?.hasExternalTasks).toBeUndefined();
});
