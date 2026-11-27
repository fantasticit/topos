import { defineSettingsPages } from '@/shared/lib/settings-page.js';
import { TaskImportSettings } from './TaskImportSettings.js';
import { TaskIslandSettings } from './TaskIsland.js';

export const taskSettingsPages = defineSettingsPages([
  {
    id: 'task-island',
    title: '任务状态浮窗',
    description: '查看运行与待确认事项',
    group: 'data-security',
    parent: 'task-management',
    order: 100,
    component: TaskIslandSettings,
  },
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
