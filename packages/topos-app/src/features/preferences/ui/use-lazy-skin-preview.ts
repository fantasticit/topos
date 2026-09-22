import { useEffect, useRef, useState } from 'react';

const listeners = new Map<Element, (visible: boolean) => void>();
let previewObserver: IntersectionObserver | undefined;

function observerOf(): IntersectionObserver {
  previewObserver ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        listeners.get(entry.target)?.(entry.isIntersecting);
      }
    },
    { rootMargin: '200px 0px' },
  );
  return previewObserver;
}

/** 视口附近才把完整壁纸交给 CSS；远离后撤下，卡片本身始终可选。 */
export function useLazySkinPreview(id: string, hasHero: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!hasHero || node === null) {
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = observerOf();
    listeners.set(node, setVisible);
    observer.observe(node);
    return () => {
      listeners.delete(node);
      observer.unobserve(node);
      if (listeners.size === 0) {
        observer.disconnect();
        previewObserver = undefined;
      }
    };
  }, [id, hasHero]);
  return { ref, visible };
}
