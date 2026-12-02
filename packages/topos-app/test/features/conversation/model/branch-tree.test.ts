import { expect, it } from 'vitest';
import { branchNodes } from '@/features/conversation/model/branch-tree.js';
it('按真实父子关系建立任务族，孤立任务独立存在且拒绝循环', () => {
  const a = { workspaceId: 'w', sessionId: 'a' },
    b = { workspaceId: 'w', sessionId: 'b' },
    c = { workspaceId: 'w', sessionId: 'c' };
  const result = branchNodes(
    [a, b, c],
    [
      { ref: a, newRef: b },
      { ref: b, newRef: a },
    ],
  );
  expect(result.map((node) => node.item.sessionId)).toEqual(['a', 'c']);
  expect(result[0]?.children.map((node) => node.item.sessionId)).toEqual(['b']);
  expect(result[0]?.children[0]?.children).toEqual([]);
});
