import { AuxiliaryModelsPage } from './AuxiliaryModelsPage.js';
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
    keywords: ['供应商', '导入', '导出', '托管', '排序', '本机服务'],
    component: ModelsSettingsPage,
  },
  {
    id: 'model-groups',
    title: '模型组',
    description: '组合多个候选模型，在任务输入框中按组选择。',
    group: 'model',
    order: 20,
    keywords: ['轮转', '权重'],
    component: ModelGroupsPage,
  },
  {
    id: 'auxiliary',
    title: '辅助模型',
    description: '在后台处理任务标题、下一步建议等辅助用途。',
    group: 'model',
    order: 30,
    keywords: ['任务标题', '下一步推荐', '下一步建议', '后台', '收藏模型'],
    component: AuxiliaryModelsPage,
  },
]);
