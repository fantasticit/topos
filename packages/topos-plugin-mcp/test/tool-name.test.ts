import { describe, expect, it } from 'vitest';

import { exposedToolName } from '@/tool-name';

describe('MCP 工具暴露名', () => {
  it('合法短名称原样挂在服务器前缀后', () => {
    expect(exposedToolName('github', 'list_issues')).toBe('mcp__github__list_issues');
  });

  it('非法或过长名称规范化并带稳定摘要，且不超过模型工具名上限', () => {
    const remote = `repo.issue/list:${'很长'.repeat(40)}`;
    const first = exposedToolName('github', remote);
    const second = exposedToolName('github', remote);

    expect(first).toBe(second);
    expect(first).toMatch(/^mcp__github__[A-Za-z0-9_-]+_[a-f0-9]{12}$/);
    expect(first.length).toBeLessThanOrEqual(64);
  });
});
