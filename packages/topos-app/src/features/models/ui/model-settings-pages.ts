import { defineSettingsPages } from '@/shared/lib/settings-page.js';
import { ModelsSettingsPage } from './ModelsSettingsPage.js';
import { ModelGroupsPage } from './ModelGroupsPage.js';

export const MODEL_SETTINGS_PAGES = defineSettingsPages([
  {
    id: 'model',
    title: '模型供应商',
    description: '连接模型来源，管理目录和调用配置。',
    group: 'model',
    order: 10,
    keywords: ['供应商', '导入', '导出', '托管', '排序', '辅助模型', '标题', '后台', '本机服务'],
    component: ModelsSettingsPage,
  },
  {
    id: 'model-groups',
    title: '模型组',
    description: '组合候选模型，管理选择方式与最近采用。',
    group: 'model',
    order: 20,
    keywords: ['轮转', '权重'],
    component: ModelGroupsPage,
  },
]);
