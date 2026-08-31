import type { PluginPresentationManifest } from '@topos/ui-extension';

/** 浏览器安全的呈现声明；不得从运行时根入口引入 Node 依赖。 */
export const IMAGE_GENERATION_PRESENTATION: PluginPresentationManifest = {
  tools: {
    image_generate: { label: '生成图像', tone: 'violet', icon: 'image', output: 'markdown' },
  },
};
