/**
 * 配置页的三个 control：读（两节表单 + 两行状态）、存、恢复默认搜索服务
 * （`openspec/changes/topos-web-config-ui` design §二、§四）。
 *
 * - **只写本插件自己的命名空间**（`extensions["topos.web"]`），写走 core 公开的 `mutateSystemConfig`——
 *   用户级配置是模型、扩展与工作区登记共用的一份，不能另起一个读改写。
 * - **状态与运行时同一套判据**：网络状态读 `webSettingsOf`（与运行贡献同一个函数、同一份环境——control 与
 *   运行贡献的 `environment` 在桌面宿主上都是 `host.env`，tasks 1.3），搜索状态读 `searchStatusOf`。
 * - **密钥不出 control**（裁决 Q1）：模型文档只经 `search-facts.ts` 取「网页搜索」一个槽的非机密事实。
 */
import {
  mutateSystemConfig,
  readSystemConfig,
  type ProcessContext,
  type SystemConfig,
} from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { needsSystemProxy, webSettingsOf } from './config.js';
import { networkStatusOf } from './network-status.js';
import { searchSlotFactsOf, searchStatusViewOf } from './search-facts.js';
import {
  WEB_SETTINGS_METHODS,
  WEB_SETTINGS_READ_METHOD,
  WEB_SETTINGS_RESET_PROVIDER_METHOD,
  WEB_SETTINGS_SAVE_METHOD,
  type WebSettingsForm,
  type WebSettingsSaveResult,
  type WebSettingsView,
} from './settings-contract.js';
import {
  effectiveProxyOf,
  rejectionOf,
  webFormOf,
  webSectionOf,
  withoutSearchProvider,
  withWebForm,
} from './settings-store.js';
import { cachedSystemProxy, execRunner, type CommandRunner } from './system-proxy.js';

export interface WebSettingsControlDeps {
  readonly platform?: NodeJS.Platform | undefined;
  readonly runner?: CommandRunner | undefined;
  readonly now?: (() => number) | undefined;
}

type Environment = Readonly<Record<string, string | undefined>>;

function runtimeOf(context: PluginControlContext): ProcessContext {
  if (context.runtime === undefined) {
    throw new ControlError(
      'WEB_SETTINGS_UNAVAILABLE',
      '网页访问的设置暂时无法读取：当前应用没有提供用户配置存储。请更新到最新版本的应用后重试。',
    );
  }
  return context.runtime;
}

async function viewOf(
  config: SystemConfig,
  env: Environment,
  deps: WebSettingsControlDeps,
): Promise<WebSettingsView> {
  const section = webSectionOf(config);
  const systemProxy = needsSystemProxy(section, env)
    ? await cachedSystemProxy(
        deps.platform ?? process.platform,
        deps.runner ?? execRunner,
        deps.now,
      )
    : undefined;
  const settings = webSettingsOf(section, env, systemProxy);
  return {
    search: searchStatusViewOf(searchSlotFactsOf(config.models), settings),
    network: networkStatusOf(settings),
    form: webFormOf(section),
  };
}

function invalidParams(field: string, expected: string): ControlError {
  return new ControlError('INVALID_PARAMS', `${field} 必须是${expected}。`, { rpcCode: -32602 });
}

function optionalText(params: Record<string, unknown>, field: string): string | null {
  const value = params[field];
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw invalidParams(field, '字符串或 null');
  }
  return value.trim() === '' ? null : value.trim();
}

function flag(params: Record<string, unknown>, field: string): boolean {
  const value = params[field] ?? false;
  if (typeof value !== 'boolean') {
    throw invalidParams(field, '布尔值');
  }
  return value;
}

function textList(params: Record<string, unknown>, field: string): readonly string[] {
  const value = params[field] ?? [];
  if (!Array.isArray(value) || value.some((one) => typeof one !== 'string')) {
    throw invalidParams(field, '字符串数组');
  }
  return (value as string[]).map((one) => one.trim().toLowerCase()).filter((one) => one !== '');
}

function wantedFormOf(params: Record<string, unknown>): WebSettingsForm {
  return {
    endpoint: optionalText(params, 'endpoint'),
    allowOtherChannel: flag(params, 'allowOtherChannel'),
    proxy: optionalText(params, 'proxy'),
    noProxy: textList(params, 'noProxy'),
    allowFakeIp: flag(params, 'allowFakeIp'),
  };
}

async function save(
  context: PluginControlContext,
  docs: ProcessContext['docs'],
  params: Record<string, unknown>,
  deps: WebSettingsControlDeps,
): Promise<WebSettingsSaveResult> {
  const env = context.environment ?? {};
  const wanted = wantedFormOf(params);
  const current = await readSystemConfig(docs);
  const form = { ...wanted, proxy: effectiveProxyOf(wanted.proxy, webSectionOf(current)) };
  const rejected = rejectionOf(form);
  if (rejected !== undefined) {
    return { ...(await viewOf(current, env, deps)), rejected };
  }
  context.signal?.throwIfAborted();
  const saved = await mutateSystemConfig(docs, (latest) => {
    const config = withWebForm(latest, form);
    return { config, result: config };
  });
  return viewOf(saved, env, deps);
}

async function resetProvider(
  context: PluginControlContext,
  docs: ProcessContext['docs'],
  deps: WebSettingsControlDeps,
): Promise<WebSettingsView> {
  context.signal?.throwIfAborted();
  const saved = await mutateSystemConfig(docs, (latest) => {
    const config = withoutSearchProvider(latest);
    return { config, result: config };
  });
  return viewOf(saved, context.environment ?? {}, deps);
}

export function createWebSettingsHandler(deps: WebSettingsControlDeps = {}) {
  return async function handle(
    context: PluginControlContext,
    method: string,
    params: Record<string, unknown>,
  ): Promise<WebSettingsSaveResult> {
    const { docs } = runtimeOf(context);
    if (method === WEB_SETTINGS_SAVE_METHOD) {
      return save(context, docs, params, deps);
    }
    if (method === WEB_SETTINGS_RESET_PROVIDER_METHOD) {
      return resetProvider(context, docs, deps);
    }
    if (method !== WEB_SETTINGS_READ_METHOD) {
      throw new ControlError('METHOD_NOT_FOUND', '此插件不提供该操作。', { rpcCode: -32601 });
    }
    return viewOf(await readSystemConfig(docs), context.environment ?? {}, deps);
  };
}

export const webSettingsControl = controlContribution(
  WEB_SETTINGS_METHODS,
  createWebSettingsHandler(),
);
