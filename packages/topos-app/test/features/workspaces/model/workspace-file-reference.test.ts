import { describe, expect, it } from 'vitest';

import { classifyWorkspaceReference } from '@/features/workspaces/model/workspace-file-reference.js';

/** design.md D3：正文里的本地引用 → 工作区相对路径 / 待宿主判定的绝对路径 / 越界。 */
describe('正文本地引用的工作区判定', () => {
  it('工作区内的相对写法规范化成工作区相对路径', () => {
    expect(
      ['out/a.png', './out/a.png', 'out/../a.png', 'out//b/./c.md', 'out/修仙美女-生图版.png'].map(
        classifyWorkspaceReference,
      ),
    ).toEqual([
      { kind: 'relative', path: 'out/a.png' },
      { kind: 'relative', path: 'out/a.png' },
      { kind: 'relative', path: 'a.png' },
      { kind: 'relative', path: 'out/b/c.md' },
      { kind: 'relative', path: 'out/修仙美女-生图版.png' },
    ]);
  });

  it('查询串与锚点去掉，只打开文件', () => {
    expect(classifyWorkspaceReference('out/a.png#L10')).toEqual({
      kind: 'relative',
      path: 'out/a.png',
    });
    expect(classifyWorkspaceReference('out/a.png?v=2')).toEqual({
      kind: 'relative',
      path: 'out/a.png',
    });
  });

  it('.. 越过工作区根即越界', () => {
    for (const raw of ['../a.png', 'out/../../a.png', '../../etc/passwd']) {
      expect(classifyWorkspaceReference(raw)).toEqual({ kind: 'outside' });
    }
  });

  it('~ 开头、反斜杠、控制字符、空路径与目录都不可打开', () => {
    for (const raw of [
      '~/a.png',
      'out\\a.png',
      'out/a\u0000.png',
      'out/\u0007',
      '',
      './',
      'out/',
    ]) {
      expect(classifyWorkspaceReference(raw)).toEqual({ kind: 'outside' });
    }
  });

  it('以 / 开头的绝对路径交给宿主判定（用户裁决 3），原样带走', () => {
    expect(classifyWorkspaceReference('/Users/x/ws/out/a.png#L3')).toEqual({
      kind: 'absolute',
      path: '/Users/x/ws/out/a.png',
    });
  });
});
