/**
 * 从进程级事实造出**一个**渲染器（design「平台侧重做」一节）。
 *
 * 本包自己不具体化任何接缝（与 `@topos/doctor` 同类）：`runner` / `sandbox` / `docs` 都由
 * 调用方从它的 `ProcessContext` 交进来。调用方是插件：每个插件代、每个进程上下文惰性造一个。
 */
import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { readSystemConfig, type DocStore, type ProcessRunner, type SandboxSeam } from '@topos/core';

import { createSofficePdfConverter } from './converter.js';
import { macFontEnvironmentSignature } from './font-environment.js';
import { locateSoffice } from './locate.js';
import { createPdfRasterizer } from './rasterize.js';
import { createDocumentRenderer, type DocumentRenderer } from './renderer.js';

/** 用户级 `config.json` 的扩展命名空间（`topos.mcp` 同形）。 */
export const DOCUMENT_RENDER_CONFIG_KEY = 'topos.document-render';

export interface ProcessRendererFacts {
  readonly home: string;
  readonly homedir: string;
  readonly docs: DocStore;
  readonly runner: ProcessRunner;
  readonly sandbox: SandboxSeam;
}

export interface ProcessRendererOptions {
  readonly platform?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}

export function documentRenderCacheRoot(home: string): string {
  return path.join(home, 'cache', 'document-render');
}

/**
 * 从用户级配置读显式路径。没配、类型不对答 `undefined`；**文件读不出来时抛**——
 * 调用方把它报成「配置无法读取」，而不是悄悄回退到自动查找。
 */
export async function configuredSofficePath(docs: DocStore): Promise<string | undefined> {
  const section = (await readSystemConfig(docs)).extensions?.[DOCUMENT_RENDER_CONFIG_KEY];
  if (typeof section !== 'object' || section === null) {
    return undefined;
  }
  const value = (section as Readonly<Record<string, unknown>>).sofficePath;
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function isExecutable(file: string): boolean {
  try {
    if (!statSync(file).isFile()) {
      return false;
    }
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function listDir(dir: string): readonly string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

export function createProcessDocumentRenderer(
  facts: ProcessRendererFacts,
  options: ProcessRendererOptions = {},
): DocumentRenderer {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  return createDocumentRenderer({
    cacheRoot: documentRenderCacheRoot(facts.home),
    ...(platform === 'darwin' ? { cacheRevision: 'mac-system-fontconfig-v1' } : {}),
    ...(platform === 'darwin'
      ? { cacheEnvironmentSignature: () => macFontEnvironmentSignature(facts.homedir) }
      : {}),
    configFile: path.join(facts.home, 'config.json'),
    // 用户改了 LibreOffice 路径就重新探测：启动预热留下的结论不能顶替新配置。
    statusInputKey: async () => {
      try {
        return `path:${(await configuredSofficePath(facts.docs)) ?? ''}`;
      } catch {
        return 'unreadable';
      }
    },
    locate: async () => {
      let configuredPath: string | undefined;
      try {
        configuredPath = await configuredSofficePath(facts.docs);
      } catch (error) {
        return {
          kind: 'config-unreadable',
          detail: error instanceof Error ? error.message : String(error),
        };
      }
      return locateSoffice({
        platform,
        env,
        homedir: facts.homedir,
        configuredPath,
        isExecutable,
        listDir,
      });
    },
    createConverter: (executable, workRoot) =>
      createSofficePdfConverter({
        executable,
        runner: facts.runner,
        sandbox: facts.sandbox,
        workRoot,
        env,
        homedir: facts.homedir,
      }),
    rasterizer: createPdfRasterizer(),
  });
}
