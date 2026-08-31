import type { PluginPresentationManifest } from '@topos/ui-extension';
export const presentation: PluginPresentationManifest = {
  tools: {
    artifact_draft: { label: '编写产物', icon: 'file-pen', tone: 'blue', output: 'markdown' },
    artifact_publish: {
      label: '发布产物',
      icon: 'package-check',
      tone: 'green',
      output: 'markdown',
    },
    artifact_read: { label: '读取产物', icon: 'file-text', tone: 'blue', output: 'markdown' },
    artifact_search: { label: '搜索产物', icon: 'search', tone: 'blue', output: 'markdown' },
  },
};
