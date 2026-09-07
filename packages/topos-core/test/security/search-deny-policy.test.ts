import { expect, it } from 'vitest';
import { evaluateApprovalPolicy } from '@/security/approval-policy';

it.each([
  { root: '/workspace', target: '/workspace', denied: '/workspace/private/a.txt', block: true },
  {
    root: '/workspace',
    target: '/workspace/private',
    denied: '/workspace/private/a.txt',
    block: true,
  },
  {
    root: '/workspace',
    target: '/workspace/private-extra',
    denied: '/workspace/private',
    block: false,
  },
  {
    root: '/workspace',
    target: '/workspace/private.txt.backup',
    denied: '/workspace/private.txt',
    block: false,
  },
  { root: '/', target: '/', denied: '/private/a.txt', block: true },
  { root: 'C:/WORK', target: 'c:\\work', denied: 'C:\\work\\PRIVATE\\a.txt', block: true },
])('搜索覆盖拒绝范围使用完整路径边界：$target / $denied', ({ root, target, denied, block }) => {
  const result = evaluateApprovalPolicy({
    mode: 'autonomous',
    modeSource: 'user-default',
    effect: 'read',
    unattended: true,
    hardBlocked: false,
    taskPreapproved: true,
    searchesDescendants: true,
    target: { kind: 'path', access: 'read', root: target },
    rules: [
      {
        id: 'allow',
        effect: 'allow',
        scope: 'workspace',
        enabled: true,
        createdAt: '',
        matcher: { kind: 'path', root, access: 'read' },
      },
      {
        id: 'deny',
        effect: 'deny',
        scope: 'user',
        enabled: true,
        createdAt: '',
        matcher: { kind: 'path', root: denied, access: 'read' },
      },
    ],
  });
  expect(result.action).toBe(block ? 'deny' : 'allow');
  expect(result.matchedRuleId).toBe(block ? 'deny' : 'allow');
});
