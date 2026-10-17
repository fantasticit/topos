/**
 * 配置页的三个 control：读（路径 + 状态）、写用户级 `config.json` 里的 LibreOffice 路径、重新检测。
 *
 * **只碰本插件自己的那个命名空间**（`extensions["topos.document-render"].sofficePath`，读它的是
 * 本插件自己的渲染器），写走 core 公开的 `mutateSystemConfig`——用户级配置是模型、扩展与工作区
 * 登记共用的一份，不能另起一个读改写。
 *
 * **状态只问那一个渲染器**（`renderer-source.ts`：与运行装配、就绪自报同一个实例），这里不另判
 * 一次。保存只校验用户填的这一项本身：是不是完整路径、那里有没有一个可执行文件——显式路径无效时
 * 渲染器不会改用别处，所以不让一个明知无效的值落盘；落盘后丢掉渲染器的探测缓存，下一次状态即新值。
 */
import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

import {
  mutateSystemConfig,
  readSystemConfig,
  type ProcessContext,
  type SystemConfig,
} from '@topos/core';
import { MINIMUM_SOFFICE_VERSION, type DocumentRenderer } from '@topos/document-render';
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import type { RendererSource } from './renderer-source.js';
import { DOCUMENT_RENDER_CONFIG_KEY } from './runtime.js';
import {
  DOCUMENT_RENDER_SETTINGS_METHODS,
  SETTINGS_READ_METHOD,
  SETTINGS_REDETECT_METHOD,
  SETTINGS_SAVE_METHOD,
  type DocumentRenderSettingsSaveResult,
  type DocumentRenderSettingsView,
  type ExecutablePathProblem,
  type RenderStatusView,
} from './settings.js';

const MINIMUM_VERSION = `${String(MINIMUM_SOFFICE_VERSION.major)}.${String(MINIMUM_SOFFICE_VERSION.minor)}`;

const PATH_KEY = 'sofficePath';

export interface SettingsFileSystem {
  /** 该绝对路径是否存在、是普通文件且可执行。 */
  readonly isExecutable: (file: string) => boolean;
  readonly isAbsolute: (file: string) => boolean;
}

const NODE_FILE_SYSTEM: SettingsFileSystem = {
  isExecutable(file) {
    try {
      if (!statSync(file).isFile()) {
        return false;
      }
      accessSync(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
  isAbsolute: (file) => path.isAbsolute(file),
};

function sectionOf(config: SystemConfig): Record<string, unknown> {
  const section = config.extensions?.[DOCUMENT_RENDER_CONFIG_KEY];
  return typeof section === 'object' && section !== null
    ? { ...(section as Record<string, unknown>) }
    : {};
}

function pathOf(config: SystemConfig): string | null {
  const value = sectionOf(config)[PATH_KEY];
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function problemOf(file: string, fs: SettingsFileSystem): ExecutablePathProblem | undefined {
  if (!fs.isAbsolute(file)) {
    return 'not-absolute';
  }
  return fs.isExecutable(file) ? undefined : 'not-executable';
}

/** 只交界面要的几样：排障细节（`detail`）不出插件。 */
async function statusViewOf(renderer: DocumentRenderer): Promise<RenderStatusView> {
  const status = await renderer.status();
  return status.available
    ? { available: true, version: status.version, executable: status.executable }
    : { available: false, reason: status.reason, message: status.message };
}

async function viewOf(
  executablePath: string | null,
  fs: SettingsFileSystem,
  renderer: DocumentRenderer,
): Promise<DocumentRenderSettingsView> {
  const problem = executablePath === null ? undefined : problemOf(executablePath.trim(), fs);
  return {
    executablePath,
    ...(problem === undefined ? {} : { problem }),
    status: await statusViewOf(renderer),
    minimumVersion: MINIMUM_VERSION,
  };
}

/** `null` 删除该项；命名空间里别无他物时连命名空间一起删，不留一个空对象。 */
function withPath(config: SystemConfig, executablePath: string | null): SystemConfig {
  const extensions = { ...(config.extensions ?? {}) };
  const section = sectionOf(config);
  if (executablePath === null) {
    delete section[PATH_KEY];
  } else {
    section[PATH_KEY] = executablePath;
  }
  if (Object.keys(section).length === 0) {
    delete extensions[DOCUMENT_RENDER_CONFIG_KEY];
  } else {
    extensions[DOCUMENT_RENDER_CONFIG_KEY] = section;
  }
  return { ...config, extensions };
}

function wantedPathOf(params: Record<string, unknown>): string | null {
  const value = params.executablePath;
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new ControlError('INVALID_PARAMS', 'executablePath 必须是字符串或 null。', {
      rpcCode: -32602,
    });
  }
  return value.trim() === '' ? null : value.trim();
}

function runtimeOf(context: PluginControlContext): ProcessContext {
  if (context.runtime === undefined) {
    throw new ControlError(
      'DOCUMENT_RENDER_CONFIG_UNAVAILABLE',
      '当前应用没有提供用户配置存储，无法读取或保存 LibreOffice 路径。请更新到最新版本的应用后重试。',
    );
  }
  return context.runtime;
}

async function save(
  docs: ProcessContext['docs'],
  renderer: DocumentRenderer,
  params: Record<string, unknown>,
  fs: SettingsFileSystem,
): Promise<DocumentRenderSettingsSaveResult> {
  const wanted = wantedPathOf(params);
  const rejected = wanted === null ? undefined : problemOf(wanted, fs);
  if (rejected !== undefined) {
    return { ...(await viewOf(pathOf(await readSystemConfig(docs)), fs, renderer)), rejected };
  }
  await mutateSystemConfig(docs, (current) => ({
    config: withPath(current, wanted),
    result: undefined,
  }));
  renderer.refresh();
  return viewOf(wanted, fs, renderer);
}

export function createSettingsControlHandler(
  renderers: RendererSource,
  fs: SettingsFileSystem = NODE_FILE_SYSTEM,
) {
  return async function handle(
    context: PluginControlContext,
    method: string,
    params: Record<string, unknown>,
  ): Promise<DocumentRenderSettingsSaveResult> {
    const runtime = runtimeOf(context);
    const renderer = renderers.of(runtime);
    if (method === SETTINGS_SAVE_METHOD) {
      return save(runtime.docs, renderer, params, fs);
    }
    if (method === SETTINGS_REDETECT_METHOD) {
      renderer.refresh();
    } else if (method !== SETTINGS_READ_METHOD) {
      throw new ControlError('METHOD_NOT_FOUND', '此插件不提供该操作。', { rpcCode: -32601 });
    }
    return viewOf(pathOf(await readSystemConfig(runtime.docs)), fs, renderer);
  };
}

export function documentRenderSettingsControl(renderers: RendererSource) {
  return controlContribution(
    DOCUMENT_RENDER_SETTINGS_METHODS,
    createSettingsControlHandler(renderers),
  );
}
