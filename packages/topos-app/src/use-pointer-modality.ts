import { useEffect } from 'react';

const POINTER_ATTRIBUTE = 'data-input-pointer';

let users = 0;

function rememberPointer(event: PointerEvent): void {
  const modality = event.pointerType === 'mouse' ? 'fine' : 'coarse';
  if (document.documentElement.getAttribute(POINTER_ATTRIBUTE) !== modality) {
    document.documentElement.setAttribute(POINTER_ATTRIBUTE, modality);
  }
}

function rememberMouseMove(event: PointerEvent): void {
  if (event.pointerType === 'mouse') {
    rememberPointer(event);
  }
}

function startTracking(): void {
  window.addEventListener('pointerdown', rememberPointer, true);
  window.addEventListener('pointermove', rememberMouseMove, { capture: true, passive: true });
}

function stopTracking(): void {
  window.removeEventListener('pointerdown', rememberPointer, true);
  window.removeEventListener('pointermove', rememberMouseMove, true);
  document.documentElement.removeAttribute(POINTER_ATTRIBUTE);
}

export function usePointerModality(): void {
  useEffect(() => {
    users += 1;
    if (users === 1) {
      startTracking();
    }
    return () => {
      users -= 1;
      if (users === 0) {
        stopTracking();
      }
    };
  }, []);
}
