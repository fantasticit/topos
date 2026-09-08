import { describe, expect, it } from 'vitest';

import { buildLibraryHierarchy, fileVisualKindOf } from '@/features/library/model/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

function file(
  id: string,
  workspaceId: string | undefined,
  sessionId: string,
  name: string,
): LibraryRow {
  return {
    id,
    name,
    kind: 'other',
    status: 'available',
    bytes: 1,
    createdAt: 1,
    mediaType: 'application/octet-stream',
    sessionId,
    ...(workspaceId === undefined ? {} : { workspaceId }),
  };
}

describe('我的文件层级', () => {
  it('每个文件都位于工作区和任务两层祖先之下', () => {
    const tree = buildLibraryHierarchy(
      [file('a', 'w-a', 's-a', '报告.md'), file('b', 'w-b', 's-b', '网页/index.html')],
      [
        { id: 'w-a', name: '甲' },
        { id: 'w-b', name: '乙' },
      ],
      [
        {
          sessionId: 's-a',
          workspaceId: 'w-a',
          preview: '调研',
        },
        {
          sessionId: 's-b',
          workspaceId: 'w-b',
          preview: '开发',
        },
      ],
    );

    expect(tree.map((node) => node.groupId)).toEqual(['w-a', 'w-b']);
    expect(tree[0]?.children?.[0]?.groupId).toBe('s-a');
    expect(tree[0]?.children?.[0]?.children?.[0]?.id).toBe('a');
    expect(tree[1]?.children?.[0]?.children?.[0]?.id).toBe('dir:w-b:s-b:网页');
  });

  it('无法关联的文件仍进入明确的兜底工作区与任务', () => {
    const tree = buildLibraryHierarchy([file('x', undefined, '', '遗留.txt')], [], []);

    expect(tree[0]?.nodeType).toBe('workspace');
    expect(tree[0]?.children?.[0]?.nodeType).toBe('task');
    expect(tree[0]?.children?.[0]?.children?.[0]?.id).toContain('x');
  });
});

describe('文件图标分类', () => {
  it.each([
    ['说明.md', 'document'],
    ['页面.html', 'code'],
    ['数据.csv', 'spreadsheet'],
    ['汇报.pptx', 'presentation'],
    ['截图.png', 'image'],
    ['备份.zip', 'archive'],
    ['配置.json', 'data'],
    ['未知.bin', 'file'],
  ] as const)('%s 使用 %s 图标类别', (name, kind) => {
    expect(fileVisualKindOf(name)).toBe(kind);
  });
});
