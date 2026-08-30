import type { PluginPresentationManifest, SummarySpec } from '@topos/ui-extension';

const name: SummarySpec = {
  kind: 'coalesce',
  items: [
    { kind: 'field', path: 'name' },
    { kind: 'field', path: 'id' },
  ],
};
export const presentation: PluginPresentationManifest = {
  tools: {
    workflow_load: {
      label: '装载流程',
      tone: 'cyan',
      icon: 'workflow',
      output: 'markdown',
      summary: name,
    },
    workflow_start: {
      label: '启动流程',
      tone: 'cyan',
      icon: 'workflow',
      output: 'markdown',
      summary: name,
    },
    workflow_list: { label: '查看可用流程', tone: 'cyan', icon: 'workflow', output: 'markdown' },
  },
};
