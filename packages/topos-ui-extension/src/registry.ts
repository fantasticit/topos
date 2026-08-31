import type {
  KeyedSlotName,
  UiContribution,
  UiExtensionRegistry,
  UiScope,
  UiSlotName,
} from './types.js';
import { createUiContributionStore } from './registry-store.js';
import { createUiActivationLifecycle } from './registry-lifecycle.js';
import { compareContributions, keyOf, visibleAt } from './registry-validation.js';
import { createRegistryNotifications, type UiRegistryOptions } from './registry-notifications.js';

export function createUiExtensionRegistry(options: UiRegistryOptions = {}): UiExtensionRegistry {
  const { notify, subscribe } = createRegistryNotifications(options);
  const store = createUiContributionStore(notify);
  const lifecycle = createUiActivationLifecycle(store, notify);
  const list = <S extends UiSlotName>(
    slot: S,
    scope: UiScope = 'session',
  ): readonly UiContribution<S>[] =>
    store
      .rows(slot)
      .filter((row) => visibleAt(row, scope))
      .sort(compareContributions) as UiContribution<S>[];
  const keyed = <S extends KeyedSlotName>(
    slot: S,
    key: string,
    scope: UiScope = 'session',
  ): UiContribution<S> | undefined => list(slot, scope).find((one) => keyOf(one) === key);
  return {
    register: (owner, slot, contribution) => store.commit([{ owner, slot, contribution }], true),
    ...lifecycle,
    list,
    keyed,
    subscribe,
  };
}
