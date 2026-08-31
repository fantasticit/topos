import type { PluginPresentationManifest } from '@topos/ui-extension';

/** 浏览器安全的呈现声明；不得从运行时根入口引入 Node 依赖。 */
export const IMAGE_UNDERSTANDING_PRESENTATION: PluginPresentationManifest = {
  tools: {
    image_describe: { label: '理解图像', tone: 'rose', icon: 'image', output: 'markdown' },
  },
};
