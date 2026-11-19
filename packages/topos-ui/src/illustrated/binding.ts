import { illustrationClock, type ArtworkElement, type ArtworkKind } from './loader.js';

function syncArtwork(
  element: ArtworkElement,
  root: HTMLElement,
  kind: ArtworkKind,
  quiet: boolean,
): void {
  if (kind === 'button') {
    if (illustrationClock()?.calm === true) {
      element.fit?.();
      element.frame?.(illustrationClock()?.now ?? 0, 0);
    }
    return;
  }
  const input = root.querySelector<HTMLInputElement>('input');
  const slider = root.querySelector('[role="slider"]');
  if (kind === 'toggle' || kind === 'checkbox') {
    const toggle = root.querySelector('[role="switch"]');
    element.set?.(
      toggle === null ? input?.checked === true : toggle.getAttribute('aria-checked') === 'true',
      quiet,
    );
  } else if (kind === 'slider' && slider !== null) {
    element.set?.(Number(slider.getAttribute('aria-valuenow')), quiet);
  } else if (kind === 'input' && input !== null) {
    element.value = input.value;
    element.changed?.(quiet);
  } else if (kind === 'progress') {
    const progress = root.querySelector('[role="progressbar"]');
    element.set?.(Number(progress?.getAttribute('aria-valuenow') ?? 0) / 100, quiet);
  }
  if (illustrationClock()?.calm === true) {
    element.fit?.();
    element.frame?.(illustrationClock()?.now ?? 0, 0);
  }
}

/** 观察原控件的真实状态，包含受控更新、表单重置与失败回滚。 */
export function connectArtwork(
  element: ArtworkElement,
  root: HTMLElement | null,
  kind: ArtworkKind,
): () => void {
  if (root === null) {
    return () => undefined;
  }
  const sync = () => syncArtwork(element, root, kind, false);
  const activated = () => {
    if (kind === 'button') {
      element.impact?.();
    }
    queueMicrotask(sync);
  };
  const observer = new MutationObserver(sync);
  observer.observe(root, {
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-checked', 'aria-valuenow', 'checked', 'value'],
  });
  root.addEventListener('click', activated);
  root.addEventListener('input', sync);
  root.addEventListener('illustrated:sync', sync);
  root.addEventListener('change', sync);
  const reset = () => queueMicrotask(sync);
  const form = root.closest('form');
  form?.addEventListener('reset', reset);
  syncArtwork(element, root, kind, true);
  const resize = new ResizeObserver(sync);
  resize.observe(root);
  return () => {
    observer.disconnect();
    resize.disconnect();
    root.removeEventListener('click', activated);
    root.removeEventListener('input', sync);
    root.removeEventListener('illustrated:sync', sync);
    root.removeEventListener('change', sync);
    form?.removeEventListener('reset', reset);
  };
}
