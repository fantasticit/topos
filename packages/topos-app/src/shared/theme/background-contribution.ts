import type { BackgroundCompositionInput } from './background-composition.js';

const contributions = new WeakMap<HTMLElement, BackgroundCompositionInput>();
/** 可撤销的媒体合成投影；用户设置仍由各自 owner 保存。 */
export function setBackgroundContribution(
  root: HTMLElement,
  value: BackgroundCompositionInput | null,
): void {
  if (value === null) {
    contributions.delete(root);
    delete root.dataset.backgroundContribution;
  } else {
    contributions.set(root, value);
    root.dataset.backgroundContribution = 'on';
  }
}
export function backgroundContributionOf(
  root: HTMLElement,
): BackgroundCompositionInput | undefined {
  return contributions.get(root);
}
