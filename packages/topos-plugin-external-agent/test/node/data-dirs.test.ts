import path from 'node:path';

import { createAgentHomeLayout } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { externalInputsRootOf, externalWorktreesRootOf } from '@/node/data-dirs.js';

describe('外部 Agent 的磁盘落点', () => {
  const root = path.join(path.sep, 'srv', 'topos');
  const layout = createAgentHomeLayout(root);

  it('工作树根与文件引用副本根都在平台布局给出的用户层数据目录之下', () => {
    const base = layout.user('u1').dataDir('external-agent');

    expect(externalWorktreesRootOf(layout, 'u1')).toBe(path.join(base, 'worktrees'));
    expect(externalInputsRootOf(layout, 'u1')).toBe(path.join(base, 'inputs'));
  });

  it('不同用户落在不同目录', () => {
    expect(externalWorktreesRootOf(layout, 'u1')).not.toBe(externalWorktreesRootOf(layout, 'u2'));
  });

  it('不在布局保留的目录里：两个根都不会落到用户目录的其它子树', () => {
    const user = layout.user('u1');

    for (const dir of [externalWorktreesRootOf(layout, 'u1'), externalInputsRootOf(layout, 'u1')]) {
      expect(dir.startsWith(`${user.dir}${path.sep}`)).toBe(true);
      expect(dir.startsWith(user.workspacesDir)).toBe(false);
    }
  });
});
