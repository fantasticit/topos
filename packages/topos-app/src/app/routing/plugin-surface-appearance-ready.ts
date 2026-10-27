import type { SurfaceAppearanceReady } from '@topos/plugin-contract';

export type AppearanceConfirmation = SurfaceAppearanceReady | 'legacy' | null;

/** 只接受与宿主当前外观一致的确认；旧帧确认不能提前露出 iframe。 */
export function appearanceMatches(root: HTMLElement, ready: SurfaceAppearanceReady): boolean {
  return (
    ready.scheme === (root.dataset['scheme'] === 'dark' ? 'dark' : 'light') &&
    ready.backgroundImage === (root.dataset['bgImage'] === 'on' ? 'on' : 'off')
  );
}

export function appearanceCanReveal(root: HTMLElement, ready: AppearanceConfirmation): boolean {
  return ready === 'legacy' || (ready !== null && appearanceMatches(root, ready));
}

export function appearanceReadySignal(
  root: HTMLElement,
  onAccepted: (ready: SurfaceAppearanceReady) => void,
) {
  return (value: unknown): boolean => {
    if (
      typeof value !== 'object' ||
      value === null ||
      (value as { kind?: unknown }).kind !== 'topos.surface.appearance-ready'
    ) {
      return false;
    }
    const ready = value as SurfaceAppearanceReady;
    if (appearanceMatches(root, ready)) {
      onAccepted(ready);
    }
    return true;
  };
}
