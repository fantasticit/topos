/**
 * **资料库按目录折起来，不再把整棵树摊平。**
 *
 * 此前那张表一行一个文件，名字是完整路径：
 * `kanban/node_modules/xmlchars/xmlns/1.0/ed3.js`。一次 `npm install` 之后，
 * 整页翻不到头，而用户真正想找的那几份自己产出的东西埋在几千行依赖里。
 *
 * 折成树之后：顶层只有 `kanban`，点开才往下走。
 *
 * ## 目录节点上的那几格显示什么
 *
 * - **大小**：底下所有文件的总和。这一格因此有了新的用处——一眼看出哪个目录占地方。
 * - **时间**：底下最新的那一个。目录本身没有时间，取"最近动过"最接近人的直觉。
 * - **类型**：一律是目录，不去猜"这个目录主要装什么"。
 *
 * ## 判据
 *
 * 纯函数，不碰组件：折树这件事与用什么表格画无关，而组件那一层的用例跑起来贵得多。
 */
import { describe, expect, it } from 'vitest';

import { foldLibraryTree, type LibraryTreeNode } from '@/features/library/model/library-tree.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

function file(name: string, bytes = 10, createdAt = 1): LibraryRow {
  return {
    id: `id:${name}`,
    name,
    kind: 'code',
    status: 'ok',
    bytes,
    createdAt,
    mediaType: 'text/plain',
    sessionId: 's1',
  } as LibraryRow;
}

/** 只看名字与是不是目录，读起来比整棵对象树省事。 */
function shape(nodes: readonly LibraryTreeNode[]): unknown {
  return nodes.map((node) =>
    node.children === undefined ? node.name : { [node.name]: shape(node.children) },
  );
}

describe('把平铺的路径折成树', () => {
  it('同一个目录下的文件收进那个目录', () => {
    const tree = foldLibraryTree([file('kanban/a.ts'), file('kanban/b.ts')]);

    expect(shape(tree)).toEqual([{ kanban: ['a.ts', 'b.ts'] }]);
  });

  it('多层路径逐级折', () => {
    const tree = foldLibraryTree([file('kanban/src/hooks/use.ts'), file('kanban/package.json')]);

    expect(shape(tree)).toEqual([{ kanban: [{ src: [{ hooks: ['use.ts'] }] }, 'package.json'] }]);
  });

  /**
   * 顶层没有目录的（直接就是文件名）照旧摆在顶层，不硬造一个根。
   *
   * 位置在目录之后——这一条问的是"有没有被套进去"，排序由下面那条专门管。
   */
  it('顶层的裸文件不被套进目录', () => {
    const tree = foldLibraryTree([file('report.md'), file('kanban/a.ts')]);

    expect(shape(tree)).toEqual([{ kanban: ['a.ts'] }, 'report.md']);
  });

  it('目录的大小是底下所有文件之和', () => {
    const tree = foldLibraryTree([file('d/a.ts', 100), file('d/sub/b.ts', 250)]);
    const dir = tree[0] as LibraryTreeNode;

    expect(dir.bytes).toBe(350);
    // children 里目录在前：[0] 是 `sub`（250），[1] 才是 `a.ts`（100）。
    expect((dir.children?.[0] as LibraryTreeNode).bytes).toBe(250);
    expect((dir.children?.[1] as LibraryTreeNode).bytes).toBe(100);
  });

  it('目录的时间取底下最新的那一个', () => {
    const tree = foldLibraryTree([file('d/a.ts', 1, 100), file('d/b.ts', 1, 900)]);

    expect((tree[0] as LibraryTreeNode).createdAt).toBe(900);
  });

  /**
   * **目录节点要有稳定的 key**，而且不能与文件的 id 撞——表格靠它记住展开了哪几个，
   * 撞了的话点开一个目录会把另一行也展开。
   */
  it('目录的 key 是它的路径，与文件 id 不同名', () => {
    const tree = foldLibraryTree([file('d/sub/a.ts')]);
    const dir = tree[0] as LibraryTreeNode;
    const sub = dir.children?.[0] as LibraryTreeNode;

    expect(dir.id).toBe('dir:d');
    expect(sub.id).toBe('dir:d/sub');
  });

  /** 文件节点原样带着自己那一行的全部字段——展开之后那几列还要照常显示。 */
  it('文件节点保留原始行', () => {
    const one = file('d/a.ts', 42, 7);
    const tree = foldLibraryTree([one]);
    const leaf = (tree[0] as LibraryTreeNode).children?.[0] as LibraryTreeNode;

    expect(leaf.id).toBe(one.id);
    expect(leaf.bytes).toBe(42);
    expect(leaf.createdAt).toBe(7);
    expect(leaf.children).toBeUndefined();
  });

  /**
   * **目录在前、文件在后，各自按名字排**。一屏混排的话，找一个子目录要在几十个
   * 文件里扫——而目录是"还能往下走"的那种东西，理应先出现。
   */
  it('目录排在文件前面，同类按名字排', () => {
    const tree = foldLibraryTree([file('z.ts'), file('b/x.ts'), file('a.ts')]);

    expect(shape(tree)).toEqual([{ b: ['x.ts'] }, 'a.ts', 'z.ts']);
  });

  it('空清单折出空树', () => {
    expect(foldLibraryTree([])).toEqual([]);
  });

  /**
   * **反斜杠也当分隔符**：Windows 上产出的名字可能带 `\`，不认的话那一整条路径
   * 会变成顶层的一个超长文件名——正是这次要治的那个毛病换个平台复发。
   */
  it('反斜杠同样折', () => {
    const tree = foldLibraryTree([file('kanban\\src\\a.ts')]);

    expect(shape(tree)).toEqual([{ kanban: [{ src: ['a.ts'] }] }]);
  });
});
