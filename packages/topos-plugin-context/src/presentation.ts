import type { PluginPresentationManifest } from '@topos/ui-extension';

/** 浏览器安全的呈现声明；不得从运行时根入口引入 Node 依赖。 */
export const CONTEXT_PRESENTATION: PluginPresentationManifest = {
  tools: {
    blob_read: { label: '读取附件', tone: 'blue', icon: 'paperclip', output: 'markdown' },
  },
};
