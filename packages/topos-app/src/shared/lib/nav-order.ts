/**
 * 一级入口的排位：插件声明的 `order` 与平台自有入口的位置处于**同一根数轴**。
 *
 * 平台只认识数字，不认识谁是哪一页——侧栏与命令面板「前往」组都按枢轴把插件入口切成
 * 「在平台入口之前」与「之后」两段，两处不各写一套排序规则。
 */
export function splitAtOrder<T extends { readonly order?: number | undefined }>(
  items: readonly T[],
  pivot: number,
): { readonly before: readonly T[]; readonly after: readonly T[] } {
  return {
    before: items.filter((one) => (one.order ?? 0) < pivot),
    after: items.filter((one) => (one.order ?? 0) >= pivot),
  };
}
