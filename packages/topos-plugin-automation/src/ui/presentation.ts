import type { PluginPresentationManifest } from '@topos/ui-extension';

export const presentation: PluginPresentationManifest = {
  tools: {
    automation_create: {
      label: '新建定时任务',
      tone: 'rose',
      icon: 'hourglass',
      output: 'markdown',
    },
    automation_list: {
      label: '查看定时任务',
      tone: 'rose',
      icon: 'list-checks',
      output: 'markdown',
    },
    automation_update: {
      label: '修改定时任务',
      tone: 'rose',
      icon: 'square-pen',
      output: 'markdown',
    },
    automation_delete: { label: '删除定时任务', tone: 'rose', icon: 'eraser', output: 'markdown' },
  },
};
