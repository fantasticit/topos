import { describe, expect, it } from 'vitest';

import { McpTestCoordinator } from '@/features/mcp/ui/McpCenter.js';

describe('MCP 测试结果协调', () => {
  it('同一服务器只提交最后发起的测试结果', async () => {
    const coordinator = new McpTestCoordinator();
    const applied: string[] = [];
    let releaseFirst: ((value: string) => void) | undefined;
    const first = coordinator.run(
      'remote',
      () =>
        new Promise<string>((resolve) => {
          releaseFirst = resolve;
        }),
      (value) => applied.push(value),
    );
    const second = coordinator.run(
      'remote',
      async () => 'new',
      (value) => applied.push(value),
    );

    await second;
    releaseFirst?.('old');
    await first;

    expect(applied).toEqual(['new']);
  });
});
