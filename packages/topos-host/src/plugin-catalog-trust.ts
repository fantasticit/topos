/**
 * 随发行物插件目录的授信判据（`openspec/changes/topos-bundled-catalog-trust` design §2、§5）。
 *
 * 只有**与本后台服务一起安装**的那一份目录走结构核对：它与 Node 本体、本包的 `dist` 在同一个
 * 安装目录里，能改它的人同样能改宿主代码，逐字节重算不提供额外防护。判据只看位置——壳与手工
 * 启动都用同一个环境变量交目录，来源区分不出来，而位置正是授信理由本身。
 */
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { BundledContentVerification } from '@topos/plugin-runtime';

/** 排障开关：值为 `full` 时强制逐字节全量校验；其它值等于没设。 */
export const PLUGIN_CATALOG_VERIFY_ENV = 'TOPOS_PLUGIN_CATALOG_VERIFY';

/**
 * 打包布局（`topos-desktop/scripts/build-sidecar.mjs`）：`<resources>/sidecar/dist/*.js` 与
 * `<resources>/plugin-catalog/` 是兄弟。本文件编译后落在 `dist/` 下，上两级即 sidecar 根。
 */
export function shippedPluginCatalogRootOf(moduleUrl: string = import.meta.url): string {
  return path.resolve(path.dirname(fileURLToPath(moduleUrl)), '..', '..', 'plugin-catalog');
}

async function canonical(target: string): Promise<string | undefined> {
  try {
    return await realpath(target);
  } catch {
    return undefined;
  }
}

/** 任一侧解析不了即按非随发行物处理——宁可慢，不可误判。 */
export async function bundledCatalogVerificationOf(
  catalogRoot: string,
  shippedCatalogRoot: string,
  env: Readonly<Record<string, string | undefined>> = {},
): Promise<BundledContentVerification> {
  if (env[PLUGIN_CATALOG_VERIFY_ENV]?.trim() === 'full') {
    return 'full';
  }
  const [actual, shipped] = await Promise.all([
    canonical(catalogRoot),
    canonical(shippedCatalogRoot),
  ]);
  return actual !== undefined && actual === shipped ? 'structural' : 'full';
}
