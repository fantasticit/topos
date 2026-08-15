import { useEffect, useRef, type RefObject } from 'react';

export function useDismiss(open: boolean, onDismiss: () => void): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target;
      if (!(node instanceof Node) || ref.current?.contains(node) === true) {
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
