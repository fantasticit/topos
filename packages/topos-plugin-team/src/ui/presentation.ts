import type { PluginPresentationManifest } from '@topos/ui-extension';

export const presentation: PluginPresentationManifest = {
  tools: {
    expert_create: { label: '新建专家', tone: 'teal', icon: 'bot', output: 'markdown' },
    blackboard_read: {
      label: '读取黑板',
      tone: 'teal',
      icon: 'notebook-pen',
      output: 'markdown',
      summary: { kind: 'field', path: 'team' },
    },
    blackboard_write: {
      label: '写入黑板',
      tone: 'teal',
      icon: 'notebook-pen',
      output: 'markdown',
      summary: {
        kind: 'join',
        items: [
          { kind: 'field', path: 'team' },
          { kind: 'field', path: 'title' },
        ],
      },
    },
    team_start: { label: '召集团队', tone: 'teal', icon: 'users-round', output: 'markdown' },
    team_create: { label: '组建团队', tone: 'teal', icon: 'user-round-plus', output: 'markdown' },
  },
  assignees: {
    'topos.team.member': { label: '团队成员', tone: 'cyan', kind: 'member', icon: 'bot' },
    member: { label: '团队成员', tone: 'cyan', kind: 'member', icon: 'bot' },
  },
  processKinds: { member: { label: '成员', tone: 'cyan', icon: 'users-round' } },
};
