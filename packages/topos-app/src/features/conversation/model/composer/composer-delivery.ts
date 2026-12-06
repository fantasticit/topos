/**
 * **运行中交上来的这一句怎么送（U08）**：插话（并入当前这一轮）或排队（本轮结束后再发）。
 *
 * 判据只在这一处：这一轮收插话时默认插话、`⌥` 换成排队；不收时插话不可选，排队成为默认，
 * `⌥` 也只会是排队。不在运行中没有这道选择——那时这一句就是新的一轮。
 */
export type ComposerDelivery = 'steer' | 'queue';

/** 按发送键（或点圆钮）时的默认方式。 */
export function defaultDelivery(steerable: boolean): ComposerDelivery {
  return steerable ? 'steer' : 'queue';
}

/** 按键送出时用哪种：带 `⌥` 即另一种；插话不可选时一律排队。 */
export function deliveryOfKey(steerable: boolean, alt: boolean): ComposerDelivery {
  return alt ? 'queue' : defaultDelivery(steerable);
}

/** 交给提交那一侧的那一格：只有在跑且选了插话才带。 */
export function deliveryField(
  busy: boolean,
  delivery: ComposerDelivery | undefined,
): { readonly delivery?: 'steer' } {
  return busy && delivery === 'steer' ? { delivery: 'steer' } : {};
}
