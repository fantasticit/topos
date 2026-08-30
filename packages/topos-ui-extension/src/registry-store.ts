import { UI_SLOT_NAMES, type UiContribution, type UiDisposer, type UiSlotName } from './types.js';
import {
  assertContribution,
  keyOf,
  KEYED_SLOTS,
  type PendingContribution,
} from './registry-validation.js';

export interface UiContributionStore {
  rows(slot: UiSlotName): readonly UiContribution[];
  validate(pending: PendingContribution, staged: readonly PendingContribution[]): void;
  commit(pending: readonly PendingContribution[], emit: boolean): UiDisposer;
  removeOwner(owner: string): void;
}

function conflicts(one: UiContribution, pending: PendingContribution): boolean {
  if (one.owner === pending.owner && one.id === pending.contribution.id) {
    return true;
  }
  return KEYED_SLOTS.has(pending.slot) && keyOf(one) === keyOf(pending.contribution);
}

/** 先校验整批，再落地；disposer 只持有自己插入的对象身份。 */
export function createUiContributionStore(notify: () => void): UiContributionStore {
  const rows = new Map<UiSlotName, UiContribution[]>();
  const validate = (pending: PendingContribution, staged: readonly PendingContribution[]): void => {
    assertContribution(pending.owner, pending.slot, pending.contribution);
    const existing = [
      ...(rows.get(pending.slot) ?? []),
      ...staged
        .filter((one) => one.slot === pending.slot)
        .map(
          (one) => ({ ...one.contribution, owner: one.owner, slot: one.slot }) as UiContribution,
        ),
    ].find((one) => conflicts(one, pending));
    if (existing !== undefined) {
      throw new Error(
        `UI 座位 ${pending.slot} 的贡献 ${pending.contribution.id} 或键 ${keyOf(pending.contribution) ?? ''} 已由 ${existing.owner} 注册。`,
      );
    }
  };
  const commit = (pending: readonly PendingContribution[], emit: boolean): UiDisposer => {
    for (const [index, one] of pending.entries()) {
      validate(one, pending.slice(0, index));
    }
    const inserted = pending.map(
      (one) => ({ ...one.contribution, owner: one.owner, slot: one.slot }) as UiContribution,
    );
    for (const row of inserted) {
      rows.set(row.slot, [...(rows.get(row.slot) ?? []), row]);
    }
    if (emit && inserted.length > 0) {
      notify();
    }
    let disposed = false;
    return () => {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const row of inserted) {
        rows.set(
          row.slot,
          (rows.get(row.slot) ?? []).filter((one) => one !== row),
        );
      }
      if (inserted.length > 0) {
        notify();
      }
    };
  };
  const removeOwner = (owner: string): void => {
    let changed = false;
    for (const slot of UI_SLOT_NAMES) {
      const before = rows.get(slot) ?? [];
      const after = before.filter((row) => row.owner !== owner);
      rows.set(slot, after);
      changed ||= before.length !== after.length;
    }
    if (changed) {
      notify();
    }
  };
  return { rows: (slot) => rows.get(slot) ?? [], validate, commit, removeOwner };
}
