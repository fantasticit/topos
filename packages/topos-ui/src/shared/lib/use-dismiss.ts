import { useEffect, useRef, type RefObject } from 'react';

/**
 * **一个浮层可以有"分支"**：它的内容 portal 到了别处（`DocumentOverlay` 把菜单挂到
 * `document.body`），但点在那上面**不算点在外面**。这张表就是"哪些节点仍算这个浮层的
 * 一部分"。
 *
 * ## 这里此前还有第二张表，随跨文档那条路一起撤了
 *
 * 原先每个 root 还记着一个 `listeners`（`{ documents, handler }`），用来在**分支落在
 * 另一个 document 里**时给那个 document 补一次监听——服务的是原生浮层子视图那一档。
 * 那条路已经没有了（`DocumentOverlay` 现在明确「锚点不在主文档里就什么都不挂」），
 * 于是 `branch.ownerDocument === document` 恒成立，那个分支永远走不到。
 *
 * 撤掉它还顺手修了一处**不对称**：补上去的那次监听只在 `useDismiss` 卸载时才随
 * `documents` 一起摘，而 `registerDismissBranch` 返回的注销函数只 `current.delete(branch)`
 * ——分支先走、浮层后走的顺序下，那次监听会多活一段。当前走不到所以不是活 bug，
 * 但留着等于留一个只在某条已死路径上才会犯的错。
 */
const branches = new WeakMap<HTMLElement, Set<HTMLElement>>();

/** 把一个 portal 出去的节点登记成这个浮层的分支；返回注销函数。 */
export function registerDismissBranch(root: HTMLElement, branch: HTMLElement): () => void {
  const current = branches.get(root) ?? new Set<HTMLElement>();
  current.add(branch);
  branches.set(root, current);
  return () => {
    current.delete(branch);
  };
}

export function useDismiss(open: boolean, onDismiss: () => void): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target as Node | null;
      const root = ref.current;
      if (
        node === null ||
        typeof node.nodeType !== 'number' ||
        root?.contains(node) === true ||
        (root !== null &&
          Array.from(branches.get(root) ?? []).some((branch) => branch.contains(node)))
      ) {
        return;
      }
      onDismiss();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, onDismiss]);
  return ref;
}
