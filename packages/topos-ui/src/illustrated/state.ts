import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
let observer: MutationObserver | undefined;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (observer === undefined) {
    observer = new MutationObserver(() => listeners.forEach((notify) => notify()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-control-style', 'data-motion'],
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = undefined;
    }
  };
}

function snapshot(): boolean {
  return document.documentElement.dataset['controlStyle'] === 'illustrated';
}

/** 共享订阅，避免每个控件为同一份外观状态建立一个观察器。 */
export function useIllustratedControls(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

function motionSnapshot(): boolean {
  return (
    document.documentElement.dataset['motion'] === 'reduce' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function subscribeMotion(listener: () => void): () => void {
  const unsubscribe = subscribe(listener);
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  media.addEventListener('change', listener);
  return () => {
    unsubscribe();
    media.removeEventListener('change', listener);
  };
}

export function useIllustrationMotion(): boolean {
  return useSyncExternalStore(subscribeMotion, motionSnapshot, () => true);
}
