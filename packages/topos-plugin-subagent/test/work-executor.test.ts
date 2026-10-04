import { describe, expect, it } from 'vitest';

import { SUBAGENT_ASSIGNEE_KIND } from '@/types.js';
import { subagentWorkExecutorProvider } from '@/work-executor.js';

describe('子代理工作项执行体贡献', () => {
  it('拒绝绕过 owner 工具重复启动，空运行取消与回收保持幂等', async () => {
    const handle = subagentWorkExecutorProvider.create({ run: {} as never, config: {} });
    const executor = handle.executors[SUBAGENT_ASSIGNEE_KIND];
    if (executor === undefined) {
      throw new Error('没有贡献子代理执行体');
    }
    const item = {
      id: 'child-1',
      title: '调查',
      status: 'in_progress',
      scope: 'session',
      assignee: {
        kind: 'extension',
        extKind: SUBAGENT_ASSIGNEE_KIND,
        params: { expert: 'researcher' },
      },
      origin: { kind: 'model' },
    } as const;
    await expect(() => executor.start(item)).toThrow(/subagent_start/u);
    await expect(executor.cancel?.(item, '父项已取消')).resolves.toBeUndefined();
    await expect(handle.dispose()).resolves.toBeUndefined();
  });
});
