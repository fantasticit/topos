/**
 * 「从日常浏览器导入登录状态」的 control（U29，裁决 Q8=A：一次性导入到独立资料）。
 *
 * - 列出：本机检测到、有资料目录的 Chromium 系浏览器（见 `cookie-import/sources.ts`；只支持
 *   macOS，别的系统答空）。
 * - 导入：界面只回传浏览器标识，路径与钥匙串项由这里按标识重新查出，不认界面给的路径。依次
 *   读那个浏览器最近使用的资料的 Cookie 库副本、取钥匙串口令（系统弹授权窗口）、解密，再经该
 *   用户的内核（与工具同一个）静默启动本插件的浏览器写进它的独立资料，不覆盖已有的同一条。
 *   用户的浏览器资料只读不写（见 `cookie-import/cookie-db.ts`）。
 * - 只答成与不成：任何一步失败都答不成，不带原因、不抛给界面，也不写日志。
 */
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { ProcessContext } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { collectCookies, siteCountOf, type CollectDeps } from './cookie-import/collect.js';
import { readCookieDb } from './cookie-import/cookie-db.js';
import { readKeychainPassword } from './cookie-import/keychain.js';
import { listImportSources, type SourceFacts } from './cookie-import/sources.js';
import {
  IMPORT_METHODS,
  IMPORT_SOURCES,
  type ImportResult,
  type ImportSourceList,
} from './import-methods.js';
import { DATA_DIR_NAME, kernelFor, runtimeDepsOf, type BrowserRuntimeDeps } from './runtime.js';

export interface ImportControlDeps extends CollectDeps {
  readonly facts: () => SourceFacts;
}

function isDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

const DEFAULT_IMPORT_DEPS: ImportControlDeps = {
  facts: () => ({ platform: process.platform, homedir: homedir(), isDirectory }),
  readDb: readCookieDb,
  readKeychain: readKeychainPassword,
  now: () => Date.now(),
};

interface Scope {
  readonly runtime: ProcessContext;
  readonly userId: string;
}

function scopeOf(context: PluginControlContext): Scope {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new ControlError('PLUGIN_RUNTIME_UNAVAILABLE', 'runtime or user is unavailable');
  }
  return { runtime: context.runtime, userId: context.userId };
}

async function runImport(
  scope: Scope,
  params: Record<string, unknown>,
  deps: ImportControlDeps,
  runtimeDeps: BrowserRuntimeDeps,
): Promise<ImportResult> {
  const source = listImportSources(deps.facts()).find((one) => one.id === params.source);
  if (source === undefined) {
    return { imported: false };
  }
  try {
    const access = await kernelFor(scope.runtime, scope.userId, runtimeDeps);
    if (!('kernel' in access)) {
      return { imported: false };
    }
    // 副本放在本插件自己的数据目录下，与浏览器资料目录分开。
    const dataDir = scope.runtime.layout.user(scope.userId).dataDir(DATA_DIR_NAME);
    const cookies = await collectCookies(source, path.join(dataDir, 'import'), deps);
    const written = await access.kernel.importCookies(cookies);
    return { imported: true, sites: siteCountOf(written) };
  } catch {
    return { imported: false };
  }
}

export function createImportControl(
  overrides: Partial<ImportControlDeps> = {},
  runtimeOverrides: Partial<BrowserRuntimeDeps> = {},
) {
  const deps = { ...DEFAULT_IMPORT_DEPS, ...overrides };
  const runtimeDeps = runtimeDepsOf(runtimeOverrides);
  return controlContribution(
    IMPORT_METHODS,
    async (context, method, params): Promise<ImportSourceList | ImportResult> => {
      const scope = scopeOf(context);
      if (method === IMPORT_SOURCES) {
        return {
          sources: listImportSources(deps.facts()).map(({ id, name }) => ({ id, name })),
        };
      }
      return runImport(scope, params, deps, runtimeDeps);
    },
  );
}
