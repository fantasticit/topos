import { defineSettingsPages } from './settings-registry.js';
import {
  AboutCenter,
  ExternalConnectionsCenter,
  HelpCenter,
  UsageCenter,
} from '@/features/diagnostics/index.js';
export const SYSTEM_SETTINGS_PAGES = defineSettingsPages([
  {
    id: 'usage',
    title: '用量',
    description: '核对本机保留记录的token用量',
    group: 'support',
    order: 10,
    keywords: ['统计', '缓存'],
    component: UsageCenter,
  },
  {
    id: 'usage-history',
    title: '用量历史',
    description: '按日期、来源、模型与任务核对记录',
    group: 'support',
    order: 20,
    component: UsageCenter,
  },
  {
    id: 'help',
    title: '帮助',
    description: '指南、快捷操作与问题诊断',
    group: 'support',
    order: 40,
    component: HelpCenter,
  },
  {
    id: 'about',
    title: '关于',
    description: '应用与运行组件的信息、更新和诊断',
    group: 'support',
    order: 30,
    keywords: ['日志', '许可', '版本', '报告'],
    component: AboutCenter,
  },
  {
    id: 'remote',
    title: '远程连接',
    description: '查看服务状态与本机来源范围草稿',
    group: 'connections',
    order: 10,
    component: ExternalConnectionsCenter,
  },
  {
    id: 'shared',
    title: '共享任务',
    description: '查看服务状态与本机只读范围草稿',
    group: 'connections',
    order: 20,
    component: ExternalConnectionsCenter,
  },
]);
