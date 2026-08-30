import type { PluginPresentationManifest } from '@topos/ui-extension';

export const presentation: PluginPresentationManifest = {
  tools: {
    theme_list: { label: '查看主题', tone: 'indigo', icon: 'palette', output: 'markdown' },
    theme_save: { label: '新建主题', tone: 'indigo', icon: 'pen-line', output: 'markdown' },
    theme_apply: { label: '切换主题', tone: 'indigo', icon: 'paintbrush', output: 'markdown' },
    theme_typography: { label: '调整排版', tone: 'indigo', icon: 'type', output: 'markdown' },
  },
};
