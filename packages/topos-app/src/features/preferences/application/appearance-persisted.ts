import type { AppearanceSnapshot } from '@/features/preferences/model/preferences-state.js';
import type { PreferenceService } from '@/features/preferences/model/preferences-service.js';

/**
 * 「和上次推的一样」的判据。`pushAppearance` 往盘上写的每一格都得在这里：少一格，
 * 只改那一格时键不变、推送被当成重复跳过，重启就回去了。皮肤只取 id，避免每次比较
 * 都搬运几 MB 的 data URL；同一皮肤里的构图与叠加可以独立修改，必须另拼入键。
 */
export function appearanceSnapshotKey(state: AppearanceSnapshot): string {
  return [
    state.scheme,
    state.schemePreference,
    state.font,
    state.typeSize,
    state.skin.id,
    JSON.stringify(state.skin.heroComposition ?? null),
    state.monoFont,
    state.codeSize,
    state.motion,
    state.fontSmoothing,
    state.reduceTransparency,
  ].join('\0');
}

const persisted = new WeakMap<PreferenceService, { next: number; keys: Map<string, number> }>();

/** 设置页已先写盘的状态不再经自动同步回声重写；序号让批量渲染也能淘汰旧键。 */
export function markPersistedAppearance(
  service: PreferenceService,
  state: AppearanceSnapshot,
): void {
  const entry = persisted.get(service) ?? { next: 0, keys: new Map<string, number>() };
  entry.keys.set(appearanceSnapshotKey(state), ++entry.next);
  persisted.set(service, entry);
}

export function consumePersistedAppearance(service: PreferenceService, key: string): boolean {
  const entry = persisted.get(service);
  const sequence = entry?.keys.get(key);
  if (entry === undefined || sequence === undefined) {
    return false;
  }
  for (const [savedKey, savedSequence] of entry.keys) {
    if (savedSequence <= sequence) {
      entry.keys.delete(savedKey);
    }
  }
  return true;
}

/** 当前渲染已偏离所有已落盘状态，旧回声标记不能影响以后再次切回。 */
export function clearPersistedAppearance(service: PreferenceService): void {
  persisted.delete(service);
}
