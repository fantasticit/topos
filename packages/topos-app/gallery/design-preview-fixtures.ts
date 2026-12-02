import type { PreviewScene } from './design-preview-types.js';

/** 只由图册入口引用，样例仍归各自 owner；不进入产品装配图。 */
const modules = import.meta.glob<PreviewScene[]>('../../*/gallery/*.json', {
  eager: true,
  import: 'default',
});
export const designPreviewScenes: PreviewScene[] = Object.values(modules)
  .filter(Array.isArray)
  .flat()
  .filter((scene) => typeof scene?.id === 'string' && Array.isArray(scene.blocks));
