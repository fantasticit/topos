import { readFile } from 'node:fs/promises';
import { parseLocalModelSources } from './local-model-import-schema.js';

/** 源码采用确定的仓库布局；发行只读同目录资源，不根据 cwd 搜索回退。 */
export async function loadLocalModelSources() {
  const path = import.meta.url.endsWith('/src/local-model-import-sources.ts')
    ? '../../../distribution/topos-model-import-sources.json'
    : './local-model-import-sources.json';
  return parseLocalModelSources(JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8')));
}
