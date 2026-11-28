import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';
import { SKILL_PROMPT_FLAG } from '@/runtime.js';
import { SKILL_LIBRARY_METHODS } from '@/library-control.js';

describe('技能插件入口', () => {
  it('注册技能工具与提示词来源', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['lifecycle', 'skill-proposal-recovery'],
      ['tool', 'Skill'],
      ['tool', 'skill_install'],
      ['prompt', SKILL_PROMPT_FLAG],
      ['run', 'skill-runtime'],
      ['expert-package-projection', 'catalog-skills'],
      ['input-transform', 'skill-mention'],
      ['cli-command', 'skill'],
      ...[
        'skill.hub.categories',
        'skill.hub.sources',
        'skill.hub.sources.save',
        'skill.hub.secret',
        'skill.hub.list',
        'skill.hub.detail',
        'skill.hub.versions',
        'skill.hub.preview',
        'skill.hub.install',
        'skill.hub.installed',
        'skill.hub.uninstall',
        'skill.hub.test',
      ].map((method) => ['control', method]),
      ['control', 'skill.proposal.snapshot'],
      ['control', 'skill.proposal.preview'],
      ['control', 'skill.proposal.apply'],
      ['control', 'skill.install-archive'],
      ['control', 'skill.install-dir'],
      ['control', 'skill.archive-upload.begin'],
      ['control', 'skill.archive-upload.append'],
      ['control', 'skill.archive-upload.finish'],
      ['control', 'skill.archive-upload.preview'],
      ['control', 'skill.archive-upload.abort'],
      ['control', 'skill.list'],
      ['control', 'skill.composer.list'],
      ['control', 'skill.avatar'],
      ['control', 'skill.read'],
      ['control', 'skill.write'],
      ['control', 'skill.remove'],
      ['control', 'skill.dormant'],
      ['control', 'skill.set-enabled'],
      ['control', 'skill.state'],
      ...SKILL_LIBRARY_METHODS.map((method) => ['control', method]),
      ['surface', 'skills'],
      ['app-action', 'skill-command-reservations'],
      ['diagnostic', 'skill-catalog'],
    ]);
  });
});
