/**
 * **树的形状签名要含每一层。**
 *
 * 表格的默认展开只在挂载那一刻生效，界面靠一个随树变化的 `key` 逼它重挂。签名此前只含
 * 工作区与任务标识——树在更深的那几层变了它一个字不动，于是新形状套的是旧的展开状态。
 */
import { describe, expect, it } from 'vitest';

import {
  buildLibraryHierarchy,
  hierarchySignatureOf,
} from '@/features/library/model/library-hierarchy.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

function row(name: string): LibraryRow {
  return {
    id: name,
    name,
    kind: 'document',
    status: 'available',
    bytes: 1,
    createdAt: 1,
    mediaType: 'text/markdown',
    sessionId: 's1',
    workspaceId: 'w1',
  } as never;
}

const WORKSPACES = [{ id: 'w1', name: '工作区' }] as never;
const SESSIONS = [{ sessionId: 's1', workspaceId: 'w1', preview: '任务' }];

function signatureOf(names: readonly string[]): string {
  return hierarchySignatureOf(buildLibraryHierarchy(names.map(row), WORKSPACES, SESSIONS));
}

describe('树的形状签名', () => {
  /*
   * 两棵树的工作区与任务完全相同，**只有目录层不同**。签名只数到任务那一层的话，
   * 这两棵树在它眼里一模一样——那正是这次要修的。
   */
  it('工作区与任务相同、目录不同时也要变', () => {
    expect(signatureOf(['out/a.md'])).not.toBe(signatureOf(['drafts/a.md']));
  });

  it('同一棵树算两次是同一个签名', () => {
    expect(signatureOf(['out/a.md', 'out/b.md'])).toBe(signatureOf(['out/a.md', 'out/b.md']));
  });
});
