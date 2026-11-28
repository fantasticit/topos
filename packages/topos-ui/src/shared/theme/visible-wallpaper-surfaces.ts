import { useEffect } from 'react';

const selector =
  '[data-wallpaper-surface], .ant-card, .ant-input, .ant-input-affix-wrapper, .ant-select-selector';
const documents = new WeakMap<Document, { count: number; stop(): void }>();
/** 同一文档共享观察器；离开视口、卸载和关闭壁纸时都释放局部模糊。 */
export function observeWallpaperSurfaces(doc: Document): () => void {
  const existing = documents.get(doc);
  if (existing) {
    existing.count++;
    return () => release(doc);
  }
  if (typeof IntersectionObserver === 'undefined') {
    return () => undefined;
  }
  const targets = new Set<Element>();
  const intersection = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.setAttribute('data-wallpaper-visible', 'true');
      } else {
        entry.target.removeAttribute('data-wallpaper-visible');
      }
    }
  });
  const add = (element: Element) => {
    if (targets.has(element) || element.closest('[role="dialog"], .ant-modal, .ant-dropdown')) {
      return;
    }
    targets.add(element);
    intersection.observe(element);
  };
  const scan = (node: Element) => {
    if (node.matches(selector)) {
      add(node);
    }
    node.querySelectorAll(selector).forEach(add);
  };
  scan(doc.documentElement);
  const mutation = new MutationObserver((changes) => {
    for (const change of changes) {
      change.addedNodes.forEach((node) => {
        if (node instanceof Element) {
          scan(node);
        }
      });
    }
    for (const target of targets) {
      if (!target.isConnected) {
        intersection.unobserve(target);
        targets.delete(target);
      }
    }
  });
  mutation.observe(doc.documentElement, { childList: true, subtree: true });
  documents.set(doc, {
    count: 1,
    stop() {
      intersection.disconnect();
      mutation.disconnect();
      targets.forEach((element) => element.removeAttribute('data-wallpaper-visible'));
      targets.clear();
    },
  });
  return () => release(doc);
}
function release(doc: Document) {
  const entry = documents.get(doc);
  if (entry && --entry.count === 0) {
    entry.stop();
    documents.delete(doc);
  }
}
export function useVisibleWallpaperSurfaces(enabled: boolean) {
  useEffect(() => (enabled ? observeWallpaperSurfaces(document) : undefined), [enabled]);
}
