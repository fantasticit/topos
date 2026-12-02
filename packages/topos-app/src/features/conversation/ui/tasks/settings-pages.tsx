import { defineSettingsPages } from '@/shared/lib/settings-page.js';
import { TaskImportSettings } from './TaskImportSettings.js';

export const taskSettingsPages = defineSettingsPages([
  {
    id: 'task-import',
    title: '任务导入',
    description: '检查任务文件并导入独立副本',
    group: 'data-security',
    parent: 'task-management',
    order: 70,
    component: TaskImportSettings,
  },
]);
