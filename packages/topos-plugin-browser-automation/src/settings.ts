import path from 'node:path';
import type { DocStore } from '@topos/core';
import { DEFAULT_SITE_POLICY, isSitePolicy, type SitePolicy } from './site-policy.js';

export type { SitePolicy } from './site-policy.js';

export interface BrowserSettings {
  revision: number;
  executable: string;
  /** 网站访问审批（U33，见 `site-policy.ts`）。 */
  sitePolicy: SitePolicy;
}

function parse(raw: string): BrowserSettings {
  const value = JSON.parse(raw) as Partial<BrowserSettings>;
  const sitePolicy = value.sitePolicy ?? DEFAULT_SITE_POLICY;
  if (
    !Number.isSafeInteger(value.revision) ||
    typeof value.executable !== 'string' ||
    !isSitePolicy(sitePolicy)
  ) {
    throw new Error('BROWSER_SETTINGS_INVALID');
  }
  return { revision: value.revision as number, executable: value.executable, sitePolicy };
}

/** 空串表示清空、恢复自动查找；非空必须是完整路径。 */
function executableOf(params: Record<string, unknown>): string {
  const executable = typeof params.executable === 'string' ? params.executable.trim() : undefined;
  if (
    executable === undefined ||
    executable.length > 4096 ||
    (executable !== '' && !path.isAbsolute(executable))
  ) {
    throw new Error('BROWSER_EXECUTABLE_INVALID');
  }
  return executable;
}

function sitePolicyOf(params: Record<string, unknown>): SitePolicy {
  if (!isSitePolicy(params.sitePolicy)) {
    throw new Error('BROWSER_SITE_POLICY_INVALID');
  }
  return params.sitePolicy;
}

export function createBrowserSettings(docs: DocStore) {
  const read = async (): Promise<BrowserSettings> => {
    const raw = await docs.read('settings.json');
    return raw === null
      ? { revision: 0, executable: '', sitePolicy: DEFAULT_SITE_POLICY }
      : parse(raw);
  };
  /** 乐观并发：版本对上才按 `change` 改一项并落盘，其余项原样保留。 */
  const update = async (
    params: Record<string, unknown>,
    change: () => Partial<BrowserSettings>,
    signal?: AbortSignal,
  ): Promise<BrowserSettings> => {
    if (!docs.runExclusive) {
      throw new Error('BROWSER_LOCK_UNAVAILABLE');
    }
    return docs.runExclusive('settings.json', async () => {
      const value = await read();
      if (value.revision !== params.expectedRevision) {
        throw new Error('BROWSER_SETTINGS_CONFLICT');
      }
      const next = { ...value, ...change(), revision: value.revision + 1 };
      signal?.throwIfAborted();
      await docs.write('settings.json', JSON.stringify(next));
      return next;
    });
  };
  return {
    read,
    /** 保存浏览器程序路径。 */
    save(params: Record<string, unknown>, signal?: AbortSignal) {
      return update(params, () => ({ executable: executableOf(params) }), signal);
    },
    /** 保存网站访问审批。 */
    saveSitePolicy(params: Record<string, unknown>, signal?: AbortSignal) {
      return update(params, () => ({ sitePolicy: sitePolicyOf(params) }), signal);
    },
  };
}
