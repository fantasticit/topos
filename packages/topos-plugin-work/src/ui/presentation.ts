import type { PluginPresentationManifest, SummarySpec } from '@topos/ui-extension';

const status: SummarySpec = {
  kind: 'map',
  value: { kind: 'field', path: 'status' },
  labels: {
    pending: '待办',
    in_progress: '运行中',
    running: '运行中',
    done: '已完成',
    completed: '已完成',
    blocked: '受阻',
    failed: '失败',
    interrupted: '已中断',
    cancelled: '已取消',
  },
};
const title: SummarySpec = {
  kind: 'lookup',
  namespace: 'workTitle',
  value: { kind: 'field', path: 'id' },
};

export const presentation: PluginPresentationManifest = {
  replay: {
    work: {
      label: '任务清单',
      summary: {
        kind: 'join',
        items: [
          { kind: 'firstLine', value: { kind: 'field', path: 'text' } },
          { kind: 'count', path: 'workIds', suffix: ' 项' },
        ],
      },
    },
  },
  tools: {
    work_create: {
      label: '任务列表',
      tone: 'green',
      icon: 'list-checks',
      output: 'markdown',
      summary: {
        kind: 'coalesce',
        items: [
          { kind: 'count', path: 'items', suffix: ' 项' },
          { kind: 'field', path: 'title' },
        ],
      },
    },
    work_update: {
      label: '任务列表',
      tone: 'green',
      icon: 'list-checks',
      output: 'markdown',
      summary: { kind: 'join', items: [title, status], separator: ' → ' },
    },
    work_query: {
      label: '任务列表',
      tone: 'green',
      icon: 'list-checks',
      output: 'markdown',
      summary: { kind: 'coalesce', items: [status, { kind: 'field', path: 'id' }] },
    },
    work_waive: {
      label: '任务列表',
      tone: 'green',
      icon: 'list-checks',
      output: 'markdown',
      summary: title,
    },
  },
  assignees: { job: { label: '后台作业', tone: 'teal' }, user: { label: '待处理', tone: 'amber' } },
};
