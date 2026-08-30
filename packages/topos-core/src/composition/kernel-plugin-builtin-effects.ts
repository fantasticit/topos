import { createDisposer, type Disposer } from '../registry/disposer.js';

interface SharedEffect {
  readonly signature: readonly unknown[];
  readonly dispose: Disposer;
  references: number;
}

const effects = new Map<string, SharedEffect>();

/** 同 realm 的多组合根仅共享同一可信 builtin 实现；字符串同名不等于实现相同。 */
export function retainBuiltinEffect(
  owner: string,
  key: string,
  signature: readonly unknown[],
  install: () => Disposer,
): Disposer {
  const identity = JSON.stringify([owner, key]);
  let effect = effects.get(identity);
  if (
    effect !== undefined &&
    (effect.signature.length !== signature.length ||
      signature.some((part, index) => part !== effect?.signature[index]))
  ) {
    throw new TypeError(`内置插件 ${owner} 的 ${key} 已由不同实现登记，拒绝共享。`);
  }
  if (effect === undefined) {
    effect = { signature, dispose: install(), references: 0 };
    effects.set(identity, effect);
  }
  const held = effect;
  held.references += 1;
  return createDisposer(() => {
    held.references -= 1;
    if (held.references === 0) {
      effects.delete(identity);
      held.dispose();
    }
  });
}
