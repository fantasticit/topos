import type { UiOwnerRegistrar } from '@topos/ui-extension';
import './genui.css';
import { mountFence } from './MountedSurface.js';
import { mountPanel, mountLauncher } from './SessionPanel.js';
import { clearGenUiStateCache } from './ui-state.js';
import { mountTool } from './ToolSurface.js';

export const owner = '@topos/plugin-genui';
export const presentation = {
  tools: {
    genui_render: {
      label: '生成交互界面',
      tone: 'teal',
      icon: 'notebook-pen',
      output: 'plain' as const,
    },
  },
};

export function activateUi(registrar: UiOwnerRegistrar) {
  for (const key of ['topos-ui', 'dsh-ui']) {
    registrar.register('markdown.fence', {
      id: `${owner}:${key}`,
      key,
      scope: 'session',
      mount: mountFence,
    });
  }
  registrar.register('transcript.aside', {
    id: `${owner}:panel`,
    region: 'sidepanel',
    scope: 'session',
    mount: mountPanel,
    launcher: mountLauncher,
  });
  registrar.register('transcript.tool', {
    id: `${owner}:tool`,
    key: 'genui_render',
    scope: 'session',
    mount: mountTool,
  });
  return clearGenUiStateCache;
}
