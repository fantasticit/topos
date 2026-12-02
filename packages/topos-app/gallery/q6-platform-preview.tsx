export const PLATFORM_VIEWS = [
  'catalog',
  'package',
  'retirement',
  'model-import',
  'migration',
  'storage',
  'usage',
  'about',
  'diagnostics',
] as const;
import type { PreviewDefinition } from './q6-preview-kit.js';
import { CatalogPreview } from './q6-catalog-preview.js';
import {
  AboutPreview,
  DiagnosticsPreview,
  MigrationPreview,
  ModelImportPreview,
  StoragePreview,
  UsagePreview,
} from './q6-data-preview.js';
export function platformPreview(view: string): PreviewDefinition {
  const entries: Record<string, PreviewDefinition> = {
    catalog: {
      title: '插件',
      description: '本机目录与安装',
      placement: 'collection',
      Component: CatalogPreview,
    },
    package: {
      title: '插件',
      description: '检查本机包',
      placement: 'collection',
      Component: (props) => <CatalogPreview {...props} review />,
    },
    retirement: {
      title: '插件',
      description: '退役与替代',
      placement: 'collection',
      Component: (props) => <CatalogPreview {...props} retirement />,
    },
    'model-import': {
      title: '模型来源',
      description: '从本机应用导入',
      placement: 'settings',
      Component: ModelImportPreview,
    },
    migration: {
      title: '通用',
      description: '本机迁移助理',
      placement: 'settings',
      Component: MigrationPreview,
    },
    storage: {
      title: '存储空间',
      description: '目录、缓存与历史维护',
      placement: 'settings',
      Component: StoragePreview,
    },
    usage: {
      title: '用量历史',
      description: '本机 token 趋势',
      placement: 'settings',
      Component: UsagePreview,
    },
    about: {
      title: '关于',
      description: '本机更新与许可',
      placement: 'settings',
      Component: AboutPreview,
    },
    diagnostics: {
      title: '帮助',
      description: '诊断与反馈材料',
      placement: 'settings',
      Component: DiagnosticsPreview,
    },
  };
  const entry = entries[view];
  if (!entry) {
    throw new Error('未找到该初稿，请从索引重新选择。');
  }
  return entry;
}
