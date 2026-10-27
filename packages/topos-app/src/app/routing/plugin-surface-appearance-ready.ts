import type { SurfaceAppearanceReady } from '@topos/plugin-contract';

/** 只接受与宿主当前外观一致的确认；旧帧确认不能提前露出 iframe。 */
export function appearanceReadySignal(root: HTMLElement, onAccepted: () => void) {
  return (value: unknown): boolean => {
    if (
      typeof value !== 'object' ||
      value === null ||
      (value as { kind?: unknown }).kind !== 'topos.surface.appearance-ready'
    ) {
      return false;
    }
    const ready = value as SurfaceAppearanceReady;
    if (
      ready.scheme === (root.dataset['scheme'] === 'dark' ? 'dark' : 'light') &&
      ready.backgroundImage === (root.dataset['bgImage'] === 'on' ? 'on' : 'off')
    ) {
      onAccepted();
    }
    return true;
  };
}
