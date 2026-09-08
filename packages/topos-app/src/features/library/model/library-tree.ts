/**
 * 资料库那张表：**把平铺的路径折成一棵树**。
 *
 * 此前一行一个文件、名字是完整路径（`kanban/node_modules/xmlchars/xmlns/1.0/ed3.js`）。
 * 一次 `npm install` 之后整页翻不到头，而用户自己产出的那几份埋在几千行依赖里——
 * 那张表因此谁也用不上。折起来之后顶层只有 `kanban`，点开才往下走。
 *
 * **纯派生，不持有状态**：展开了哪几个由表格自己记（`rowKey`），这里只回答
 * "这堆路径长成什么形状"。
 */
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

export interface LibraryTreeNode extends LibraryRow {
  readonly treeKey?: string;
  readonly nodeType?: 'workspace' | 'task' | 'directory' | 'file';
  readonly groupId?: string;
  /** 有它就是目录。**文件节点不带这个键**（不是空数组）——表格靠它决定摆不摆展开箭头。 */
  readonly children?: readonly LibraryTreeNode[];
}

/** 目录节点的 id 前缀。**必须与文件的 id 分开**：撞了的话点开一个目录会连带展开另一行。 */
const DIR_PREFIX = 'dir:';

interface Building {
  readonly path: string;
  readonly name: string;
  readonly dirs: Map<string, Building>;
  readonly files: LibraryRow[];
}

function emptyDir(path: string, name: string): Building {
  return { path, name, dirs: new Map(), files: [] };
}

/**
 * 拆一条路径。**两种分隔符都认**：Windows 上产出的名字带 `\`，不认的话整条路径
 * 会变成顶层一个超长文件名——正是这次要治的毛病换个平台复发。
 *
 * 空段直接丢（`a//b`、结尾的斜杠），它们不代表任何一层目录。
 */
function segmentsOf(name: string): readonly string[] {
  return name
    .split(/[\\/]+/u)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

export function foldLibraryTree(rows: readonly LibraryRow[]): readonly LibraryTreeNode[] {
  const root = emptyDir('', '');
  for (const row of rows) {
    const parts = segmentsOf(row.name);
    let cursor = root;
    /*
     * **顶层的裸文件自然落在 root**：只有一段时 `slice(0, -1)` 是空数组，下面这个
     * 循环一次都不转，`row` 直接进 `root.files`。
     *
     * 这里原本还有一句 `if (parts.length <= 1)` 的提前返回——变异检验证明它杀不死：
     * 改成恒假之后十条用例一条都不红，因为它与循环体的行为**完全一致**。
     * 一句永远不会红的防御比没有更糟，它让人以为那件事是它在守。
     */
    for (const part of parts.slice(0, -1)) {
      const path = cursor.path === '' ? part : `${cursor.path}/${part}`;
      const next = cursor.dirs.get(part) ?? emptyDir(path, part);
      cursor.dirs.set(part, next);
      cursor = next;
    }
    cursor.files.push(row);
  }
  return nodesOf(root);
}

/**
 * **目录在前、文件在后，各自按名字排。**
 *
 * 混排的话，找一个子目录要在几十个文件里扫——而目录是"还能往下走"的那种东西，
 * 理应先出现。`localeCompare` 让中文名也排得像回事。
 */
function nodesOf(dir: Building): readonly LibraryTreeNode[] {
  const dirs = [...dir.dirs.values()]
    .map((one) => dirNodeOf(one))
    .sort((left, right) => left.name.localeCompare(right.name));
  const files = dir.files
    .map((row) => fileNodeOf(row))
    .sort((left, right) => left.name.localeCompare(right.name));
  return [...dirs, ...files];
}

/** 文件节点：原样带着那一行的全部字段，只把名字换成最后一段。 */
function fileNodeOf(row: LibraryRow): LibraryTreeNode {
  const parts = segmentsOf(row.name);
  return { ...row, name: parts[parts.length - 1] ?? row.name };
}

/**
 * 目录节点上那几格显示什么：
 *
 * - **大小**是底下所有文件之和——这一格因此有了新用处：一眼看出哪个目录占地方；
 * - **时间**取底下最新的那一个，"最近动过"最接近人对目录的直觉；
 * - **类型**一律是目录，不去猜"这个目录主要装什么"。
 */
function dirNodeOf(dir: Building): LibraryTreeNode {
  const children = nodesOf(dir);
  const bytes = children.reduce((sum, node) => sum + (node.bytes || 0), 0);
  const createdAt = children.reduce((latest, node) => Math.max(latest, node.createdAt || 0), 0);
  return {
    id: `${DIR_PREFIX}${dir.path}`,
    name: dir.name,
    kind: 'directory',
    status: 'ok',
    bytes,
    createdAt,
    mediaType: 'inode/directory',
    sessionId: '',
    children,
  };
}

/** 这一行是不是目录。**判据是有没有子节点**，不是名字长什么样。 */
export function isDirectoryNode(node: LibraryTreeNode): boolean {
  return node.children !== undefined;
}

export function isLibraryGroupNode(node: LibraryTreeNode): boolean {
  return node.nodeType === 'workspace' || node.nodeType === 'task';
}
