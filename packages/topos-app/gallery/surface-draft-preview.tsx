/** 常规 Vite 应用内入口；所有 owner 初稿均进入静态可分析的构建图。 */
import { loadDraftEntries } from './surface-draft-loader.js';
import { mountDraftPreview } from './surface-draft-host.js';
export const draftReady = loadDraftEntries().then(mountDraftPreview);
