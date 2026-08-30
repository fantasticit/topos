import type { PluginPresentationManifest } from '@topos/ui-extension';

/** 浏览器安全的呈现声明；不得从运行时根入口引入 Node 依赖。 */
export const WIKI_PRESENTATION: PluginPresentationManifest = {
  tools: {
    wiki_init: { label: '建立知识库', tone: 'blue', icon: 'list-tree', output: 'markdown' },
    wiki_ingest: { label: '收录资料', tone: 'blue', icon: 'download', output: 'markdown' },
    wiki_organize: { label: '整理知识库', tone: 'blue', icon: 'notebook-pen', output: 'markdown' },
    wiki_status: { label: '查看知识库', tone: 'blue', icon: 'file-search', output: 'markdown' },
  },
};
