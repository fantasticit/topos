import type { PluginPresentationManifest, SummarySpec } from '@topos/ui-extension';
import { EXPERT_LABELS } from './agent-identity.js';

const expert: SummarySpec = {
  kind: 'map',
  value: { kind: 'field', path: 'expert' },
  labels: EXPERT_LABELS,
};
const selected: SummarySpec = {
  kind: 'map',
  value: { kind: 'lookup', namespace: 'expertName', value: { kind: 'field', path: 'id' } },
  labels: EXPERT_LABELS,
};

export const presentation: PluginPresentationManifest = {
  replay: {
    'subagent-report': {
      label: '子代理回报',
      body: { path: 'text' },
      summary: {
        kind: 'join',
        items: [
          {
            kind: 'coalesce',
            items: [
              { kind: 'field', path: 'expert' },
              { kind: 'literal', text: '通用子代理' },
            ],
          },
          {
            kind: 'map',
            value: { kind: 'field', path: 'status' },
            labels: { completed: '已交付', failed: '未完成', interrupted: '已中止' },
          },
          { kind: 'firstLine', value: { kind: 'field', path: 'text' } },
        ],
      },
    },
  },
  tools: {
    agent_message: {
      label: '发送协作消息',
      tone: 'violet',
      icon: 'messages-square',
      output: 'markdown',
    },
    subagent_start: {
      label: '派出专家',
      tone: 'violet',
      icon: 'users-round',
      output: 'markdown',
      suppressWhenReference: 'tool-call',
      summary: {
        kind: 'join',
        items: [expert, { kind: 'firstLine', value: { kind: 'field', path: 'task' } }],
      },
    },
    subagent_ask: {
      label: '询问专家',
      tone: 'violet',
      icon: 'messages-square',
      output: 'markdown',
      summary: selected,
    },
    subagent_wait: {
      label: '等待专家',
      tone: 'violet',
      icon: 'hourglass',
      output: 'markdown',
      summary: { kind: 'coalesce', items: [selected, { kind: 'literal', text: '全部' }] },
    },
    subagent_experts: {
      label: '查看可用专家',
      tone: 'violet',
      icon: 'telescope',
      output: 'markdown',
    },
    expert_create: { label: '新建专家', tone: 'teal', icon: 'bot', output: 'markdown' },
  },
  assignees: {
    'topos.subagent': { label: '子代理', tone: 'violet', kind: 'subagent', icon: 'bot' },
    subagent: { label: '子代理', tone: 'violet', kind: 'subagent', icon: 'bot' },
  },
  processKinds: { subagent: { label: '子代理', tone: 'violet', icon: 'bot' } },
};
