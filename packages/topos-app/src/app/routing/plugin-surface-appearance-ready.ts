import type { SurfaceAppearanceReady } from '@topos/plugin-contract';
import type { SurfaceAppearanceIntent } from './surface-appearance-intent.js';

export type AppearanceConfirmation = SurfaceAppearanceReady | 'legacy' | null;

/** 外观值与最新推送序号都一致才接受确认；A→B→A 的旧 A 不能提前露出 iframe。 */
export function appearanceMatches(
  root: HTMLElement,
  ready: SurfaceAppearanceReady,
  latestRevision?: number,
  intent?: SurfaceAppearanceIntent | null,
): boolean {
  return (
    (latestRevision === undefined || ready.revision === latestRevision) &&
    (intent == null ||
      (ready.scheme === intent.scheme && ready.backgroundImage === intent.backgroundImage)) &&
    ready.scheme === (root.dataset['scheme'] === 'dark' ? 'dark' : 'light') &&
    ready.backgroundImage === (root.dataset['bgImage'] === 'on' ? 'on' : 'off')
  );
}

export function appearanceCanReveal(
  root: HTMLElement,
  ready: AppearanceConfirmation,
  latestRevision?: number,
  intent?: SurfaceAppearanceIntent | null,
): boolean {
  return (
    ready === 'legacy' || (ready !== null && appearanceMatches(root, ready, latestRevision, intent))
  );
}

export function appearanceReadySignal(
  root: HTMLElement,
  onAccepted: (ready: SurfaceAppearanceReady) => void,
  latestRevision?: () => number | undefined,
  intent?: () => SurfaceAppearanceIntent | null,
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
    if (appearanceMatches(root, ready, latestRevision?.(), intent?.())) {
      onAccepted(ready);
    }
    return true;
  };
}
