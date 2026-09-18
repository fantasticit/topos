import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';

import { foldLibraryTree, type LibraryTreeNode } from './library-tree.js';

const UNASSIGNED_WORKSPACE = '__unassigned_workspace__';
const UNASSIGNED_TASK = '__unassigned_task__';

export interface LibraryTask {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly preview?: string | undefined;
}

export function buildLibraryHierarchy(
  rows: readonly LibraryRow[],
  workspaces: readonly ListedWorkspace[],
  sessions: readonly LibraryTask[],
): readonly LibraryTreeNode[] {
  const workspaceNames = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]));
  const sessionNames = new Map(
    sessions.map((session) => [session.sessionId, session.preview ?? session.sessionId]),
  );
  const byWorkspace = groupBy(rows, (row) => row.workspaceId ?? UNASSIGNED_WORKSPACE);
  return [...byWorkspace.entries()].map(([workspaceId, workspaceRows]) => {
    const byTask = groupBy(workspaceRows, (row) => row.sessionId || UNASSIGNED_TASK);
    const taskNodes = [...byTask.entries()].map(([sessionId, taskRows]) =>
      groupNode({
        id: `task:${workspaceId}:${sessionId}`,
        groupId: sessionId,
        name: sessionNames.get(sessionId) ?? taskNameOf(sessionId),
        nodeType: 'task',
        children: prefixTree(foldLibraryTree(taskRows), workspaceId, sessionId),
      }),
    );
    return groupNode({
      id: `workspace:${workspaceId}`,
      groupId: workspaceId,
      name: workspaceNames.get(workspaceId) ?? workspaceNameOf(workspaceId),
      nodeType: 'workspace',
      children: taskNodes,
    });
  });
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    // 往里推，不重建：重建的话同一组每多一行就要复制一次前面所有行，整体是平方级。
    const bucket = grouped.get(key);
    if (bucket === undefined) {
      grouped.set(key, [row]);
    } else {
      bucket.push(row);
    }
  }
  return grouped;
}

function groupNode(input: {
  readonly id: string;
  readonly groupId: string;
  readonly name: string;
  readonly nodeType: 'workspace' | 'task';
  readonly children: readonly LibraryTreeNode[];
}): LibraryTreeNode {
  return {
    ...input,
    kind: input.nodeType,
    status: 'available',
    bytes: sumOf(input.children, 'bytes'),
    createdAt: sumOf(input.children, 'createdAt', Math.max),
    mediaType: 'inode/directory',
    sessionId: input.nodeType === 'task' ? input.groupId : '',
  };
}

function sumOf(
  nodes: readonly LibraryTreeNode[],
  field: 'bytes' | 'createdAt',
  combine: (left: number, right: number) => number = (left, right) => left + right,
): number {
  return nodes.reduce((total, node) => combine(total, node[field] || 0), 0);
}

/**
 * **一行文件在这张表里的键。**
 *
 * 表格的 `rowKey` 取的是 `treeKey`（下面 `prefixTree` 现造的那个），而"选中了哪几行"
 * 记的也只能是这些键——**两处必须由同一个函数产出**。此前选中态记的是 `row.id`，
 * 与表格的键空间完全不相交：勾一下 `onChange` 收到 `file:<空间>:<任务>:<id>`，
 * 回头 `selectedRowKeys` 却按 `row.id` 去比，算出来永远是空数组，
 * 于是勾选框当场弹回未选、「已选」一直写着 0。
 *
 * 键里必须带上工作区与任务：同一份 `id` 可以同时挂在两个分组下（`buildLibraryHierarchy`
 * 先按空间、再按任务分组），只用 `id` 会让两行绑成一行。
 */
export function libraryRowKeyOf(row: LibraryRow): string {
  return fileKeyOf(
    row.workspaceId ?? UNASSIGNED_WORKSPACE,
    row.sessionId || UNASSIGNED_TASK,
    row.id,
  );
}

function fileKeyOf(workspaceId: string, sessionId: string, id: string): string {
  return `file:${workspaceId}:${sessionId}:${id}`;
}

function prefixTree(
  nodes: readonly LibraryTreeNode[],
  workspaceId: string,
  sessionId: string,
): readonly LibraryTreeNode[] {
  return nodes.map((node) => ({
    ...node,
    treeKey:
      node.children === undefined
        ? fileKeyOf(workspaceId, sessionId, node.id)
        : `dir:${workspaceId}:${sessionId}:${node.id.replace(/^dir:/u, '')}`,
    ...(node.children === undefined
      ? {}
      : { id: `dir:${workspaceId}:${sessionId}:${node.id.replace(/^dir:/u, '')}` }),
    ...(node.children === undefined
      ? { nodeType: 'file' as const }
      : {
          nodeType: 'directory' as const,
          children: prefixTree(node.children, workspaceId, sessionId),
        }),
  }));
}

/**
 * 这棵树的**形状签名**。
 *
 * 表格的默认展开只在挂载那一刻生效，界面靠一个随树变化的 `key` 逼它重挂。签名此前只含
 * 工作区与任务标识——于是在同一个任务下翻到下一页时它一个字都没变，新页的目录仍然收着。
 */
export function hierarchySignatureOf(nodes: readonly LibraryTreeNode[]): string {
  return nodes
    .flatMap((node) => [
      node.id,
      ...(node.children === undefined ? [] : [hierarchySignatureOf(node.children)]),
    ])
    .join('\0');
}

function workspaceNameOf(id: string): string {
  return id === UNASSIGNED_WORKSPACE ? '未关联工作区' : id;
}

function taskNameOf(id: string): string {
  return id === UNASSIGNED_TASK ? '未关联任务' : id;
}

export type FileVisualKind =
  'document' | 'code' | 'spreadsheet' | 'presentation' | 'image' | 'archive' | 'data' | 'file';

export function fileVisualKindOf(name: string): FileVisualKind {
  const extension = name.split('.').pop()?.toLowerCase() ?? '';
  if (['md', 'txt', 'doc', 'docx', 'pdf'].includes(extension)) {
    return 'document';
  }
  if (['html', 'css', 'js', 'jsx', 'ts', 'tsx', 'py', 'rs', 'go', 'java'].includes(extension)) {
    return 'code';
  }
  if (['csv', 'tsv', 'xls', 'xlsx'].includes(extension)) {
    return 'spreadsheet';
  }
  if (['ppt', 'pptx', 'key', 'slide'].includes(extension)) {
    return 'presentation';
  }
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(extension)) {
    return 'image';
  }
  if (['zip', 'tar', 'gz', 'rar', '7z'].includes(extension)) {
    return 'archive';
  }
  if (['json', 'yaml', 'yml', 'xml'].includes(extension)) {
    return 'data';
  }
  return 'file';
}
