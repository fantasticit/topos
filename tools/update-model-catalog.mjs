#!/usr/bin/env node
/**
 * 重新生成随包的模型资料快照。
 *
 * 用法（先 `pnpm --filter @topos/model-catalog build`）：
 *   node tools/update-model-catalog.mjs [已下载的 api.json]
 *
 * 不给路径就从 models.dev 下载。投影逻辑在包里，自动更新走的是同一个函数。
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MODELS_DEV_URL, projectModelsDev } from '../packages/topos-model-catalog/dist/index.js';

const target = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../packages/topos-model-catalog/assets/snapshot.json',
);

async function readSource(file) {
  if (file !== undefined) {
    return JSON.parse(await readFile(file, 'utf8'));
  }
  const response = await fetch(MODELS_DEV_URL);
  if (!response.ok) {
    throw new Error(`下载模型资料失败：HTTP ${String(response.status)}`);
  }
  return response.json();
}

const version = new Date().toISOString().slice(0, 10);
const snapshot = projectModelsDev(await readSource(process.argv[2]), version);
const text = JSON.stringify(snapshot);
await writeFile(target, text);
console.log(
  `模型资料快照 ${version}：${String(Object.keys(snapshot.providers).length)} 个提供商，` +
    `${String(Object.keys(snapshot.shared).length)} 个短 ID，${String(text.length)} 字节`,
);
