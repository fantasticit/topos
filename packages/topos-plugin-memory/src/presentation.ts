import { MEMORY_REPLAY } from './ui/replay.js';
import type { PluginPresentationManifest } from '@topos/ui-extension';

export const MEMORY_PRESENTATION: PluginPresentationManifest = {
  replay: MEMORY_REPLAY,
  tools: {
    memory_write: {
      label: '写入记忆',
      tone: 'teal',
      icon: 'database',
      output: 'markdown',
      summary: {
        kind: 'coalesce',
        items: [
          { kind: 'field', path: 'title' },
          { kind: 'field', path: 'key' },
        ],
      },
    },
    memory_search: {
      label: '检索记忆',
      tone: 'teal',
      icon: 'database',
      output: 'markdown',
      summary: { kind: 'field', path: 'query' },
    },
    memory_update: {
      label: '更新记忆',
      tone: 'teal',
      icon: 'square-pen',
      output: 'markdown',
      summary: { kind: 'field', path: 'id' },
    },
    memory_remove: {
      label: '删除记忆',
      tone: 'teal',
      icon: 'eraser',
      output: 'markdown',
      summary: { kind: 'field', path: 'id' },
    },
  },
};
