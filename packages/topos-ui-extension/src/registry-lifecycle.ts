import type { UiActivation, UiDisposer, UiOwnerRegistrar } from './types.js';
import type { UiContributionStore } from './registry-store.js';
import { assertOwner, type PendingContribution } from './registry-validation.js';

/** 清理失败不得阻断其余资源释放；完成全部清理后再汇总失败。 */
function disposeAll(disposers: readonly UiDisposer[]): void {
  const errors: unknown[] = [];
  for (const dispose of disposers) {
    try {
      dispose();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, '插件界面资源清理失败。');
  }
}

export function createUiActivationLifecycle(store: UiContributionStore, notify: () => void) {
  const active = new Map<string, Set<UiDisposer>>();
  const generations = new Map<string, number>();
  const generationOf = (owner: string): number => generations.get(owner) ?? 0;
  const activate = async (owner: string, activation: UiActivation): Promise<UiDisposer> => {
    assertOwner(owner);
    const generation = generationOf(owner);
    const staged: PendingContribution[] = [];
    let open = true;
    const registrar: UiOwnerRegistrar = {
      register(slot, contribution) {
        if (!open || generationOf(owner) !== generation) {
          throw new Error(`插件 ${owner} 的界面注册事务已结束。`);
        }
        const pending = { owner, slot, contribution } as PendingContribution;
        store.validate(pending, staged);
        staged.push(pending);
      },
    };
    let pluginDispose: void | UiDisposer;
    try {
      pluginDispose = await activation(registrar);
    } finally {
      open = false;
    }
    let registrationsDispose: UiDisposer;
    try {
      if (generationOf(owner) !== generation) {
        throw new Error(`插件 ${owner} 已卸载，待完成的界面激活已取消。`);
      }
      registrationsDispose = store.commit(staged, false);
    } catch (error) {
      disposeAll([
        () => {
          throw error;
        },
        () => pluginDispose?.(),
      ]);
      throw error;
    }
    let disposed = false;
    const dispose = (): void => {
      if (disposed) {
        return;
      }
      disposed = true;
      const owned = active.get(owner);
      owned?.delete(dispose);
      if (owned?.size === 0) {
        active.delete(owner);
      }
      disposeAll([registrationsDispose, () => pluginDispose?.()]);
    };
    const owned = active.get(owner) ?? new Set<UiDisposer>();
    owned.add(dispose);
    active.set(owner, owned);
    if (staged.length > 0) {
      notify();
    }
    return dispose;
  };
  const disposeOwner = (owner: string): void => {
    generations.set(owner, generationOf(owner) + 1);
    const owned = [...(active.get(owner) ?? [])].reverse();
    active.delete(owner);
    disposeAll([...owned, () => store.removeOwner(owner)]);
  };
  return { activate, disposeOwner };
}
