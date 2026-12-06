import { objectOf } from './model-management.js';

export interface AuxiliaryOwner {
  readonly pluginId: string;
  readonly enabled: boolean;
  readonly selfEnabled: boolean;
  readonly activation?: string | undefined;
  readonly pinned?: string | undefined;
  readonly locked: boolean;
  readonly blocked: boolean;
}

/** 只投影公开目录的用途所属功能状态，启停裁决仍由宿主负责。 */
export function auxiliaryOwnersOf(raw: unknown): AuxiliaryOwner[] {
  if (!Array.isArray(raw)) {
    throw new Error('功能状态响应不完整，请重新读取。');
  }
  return raw.flatMap((one) => {
    const row = objectOf(one);
    if (typeof row.id !== 'string' || row.enablement === undefined) {
      return [];
    }
    const state = objectOf(row.enablement);
    return [
      {
        pluginId: row.id,
        enabled: state.enabled === true,
        selfEnabled: state.selfEnabled !== false,
        activation: typeof state.activation === 'string' ? state.activation : undefined,
        pinned: typeof state.pinned === 'string' ? state.pinned : undefined,
        locked: Boolean(
          state.pinned ||
          state.lockedBy ||
          (Array.isArray(state.requiredBy) && state.requiredBy.length > 0),
        ),
        blocked: typeof state.blockedBy === 'string',
      },
    ];
  });
}
