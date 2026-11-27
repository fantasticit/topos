import type { DesktopConfig } from './desktop-config.js';

export interface PrivacyPreference {
  readonly idleEnabled: boolean;
  readonly idleMinutes: number;
}
export interface DesktopBehavior {
  readonly windowBehavior?: { readonly focusGuardRequested: boolean };
  readonly privacy?: PrivacyPreference;
  readonly startup?: { readonly page: 'resume' | 'new-task' };
  readonly shortcuts?: { readonly version: 1; readonly bindings: Readonly<Record<string, string>> };
}
export function desktopBehaviorOf(raw: Readonly<Record<string, unknown>>): DesktopBehavior {
  const window = raw.windowBehavior as DesktopBehavior['windowBehavior'];
  const privacy = raw.privacy as PrivacyPreference | undefined;
  const startup = raw.startup as DesktopBehavior['startup'];
  const shortcuts = raw.shortcuts as DesktopBehavior['shortcuts'];
  return {
    ...(typeof window?.focusGuardRequested === 'boolean'
      ? { windowBehavior: { focusGuardRequested: window.focusGuardRequested } }
      : {}),
    ...(typeof privacy?.idleEnabled === 'boolean' &&
    Number.isInteger(privacy.idleMinutes) &&
    privacy.idleMinutes >= 1 &&
    privacy.idleMinutes <= 60
      ? { privacy: { idleEnabled: privacy.idleEnabled, idleMinutes: privacy.idleMinutes } }
      : {}),
    ...(startup?.page === 'resume' || startup?.page === 'new-task'
      ? { startup: { page: startup.page } }
      : {}),
    ...(shortcuts?.version === 1 && validBindings(shortcuts.bindings)
      ? { shortcuts: { version: 1, bindings: { ...shortcuts.bindings } } }
      : {}),
  };
}
function validBindings(raw: unknown): raw is Record<string, string> {
  return (
    raw !== null &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    Object.entries(raw).length <= 128 &&
    Object.entries(raw).every(
      ([key, value]) =>
        /^[a-zA-Z][a-zA-Z0-9-]{0,63}$/.test(key) &&
        typeof value === 'string' &&
        value.length <= 100,
    )
  );
}
export function focusGuardPreference(
  config: DesktopConfig,
  applied: { supported: boolean; effective: boolean },
) {
  const requested = config.windowBehavior?.focusGuardRequested ?? false;
  return {
    ...applied,
    requested,
    requiresRestart: applied.supported && requested !== applied.effective,
  };
}
export interface PrivacySnapshot {
  readonly phase: 'visible' | 'covered';
  readonly reason: 'manual' | 'idle' | null;
  readonly generation: number;
  readonly windows: readonly string[];
}
/** 状态只表达应用内容可见性，不触碰系统锁屏。输入的消费由窗口适配器执行。 */
export function createPrivacyController(initial: PrivacyPreference, now: number) {
  let preference = initial;
  let lastInput = now;
  let phase: PrivacySnapshot['phase'] = 'visible';
  let reason: PrivacySnapshot['reason'] = null;
  let generation = 0;
  const windows = new Set<string>();
  const snapshot = (): PrivacySnapshot => ({ phase, reason, generation, windows: [...windows] });
  const cover = (next: 'manual' | 'idle' = 'manual'): PrivacySnapshot => {
    if (phase !== 'covered') {
      phase = 'covered';
      reason = next;
      generation += 1;
    }
    return snapshot();
  };
  return {
    snapshot,
    cover,
    register: (id: string) => {
      windows.add(id);
      return snapshot();
    },
    unregister: (id: string) => {
      windows.delete(id);
    },
    configure: (next: PrivacyPreference) => {
      preference = next;
    },
    tick: (at: number) => {
      if (preference.idleEnabled && at - lastInput >= preference.idleMinutes * 60_000) {
        cover('idle');
      }
      return snapshot();
    },
    input: (event: { trusted: boolean; intentional: boolean; now: number }): boolean => {
      if (!event.trusted || !event.intentional) {
        return false;
      }
      lastInput = event.now;
      if (phase === 'visible') {
        return false;
      }
      phase = 'visible';
      reason = null;
      generation += 1;
      return true;
    },
  };
}
