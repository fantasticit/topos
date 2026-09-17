import { useEffect, useRef, type RefObject } from 'react';

const branches = new WeakMap<HTMLElement, Set<HTMLElement>>();
const listeners = new WeakMap<
  HTMLElement,
  { documents: Set<Document>; handler: (event: PointerEvent) => void }
>();
export function registerDismissBranch(root: HTMLElement, branch: HTMLElement): () => void {
  const current = branches.get(root) ?? new Set<HTMLElement>();
  current.add(branch);
  branches.set(root, current);
  const listener = listeners.get(root);
  if (listener !== undefined && !listener.documents.has(branch.ownerDocument)) {
    listener.documents.add(branch.ownerDocument);
    branch.ownerDocument.addEventListener('pointerdown', listener.handler, true);
  }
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
    const documents = new Set([document, ref.current?.ownerDocument ?? document]);
    const root = ref.current;
    if (root !== null) {
      (branches.get(root) ?? []).forEach((branch) => documents.add(branch.ownerDocument));
      listeners.set(root, { documents, handler: onPointerDown });
    }
    documents.forEach((doc) => doc.addEventListener('pointerdown', onPointerDown, true));
    return () => {
      if (root !== null) {
        listeners.delete(root);
      }
      documents.forEach((doc) => doc.removeEventListener('pointerdown', onPointerDown, true));
    };
  }, [open, onDismiss]);
  return ref;
}
