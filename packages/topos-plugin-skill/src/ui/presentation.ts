import type { PluginPresentationManifest } from '@topos/ui-extension';

export const presentation: PluginPresentationManifest = {
  tools: {
    Skill: {
      label: '装载技能',
      tone: 'rose',
      icon: 'puzzle',
      output: 'markdown',
      summary: {
        kind: 'coalesce',
        items: [
          { kind: 'field', path: 'name' },
          { kind: 'field', path: 'id' },
        ],
      },
    },
    skill_install: { label: '安装技能', tone: 'rose', icon: 'download', output: 'markdown' },
  },
};
