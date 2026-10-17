/**
 * 网页访问接进一次运行的那几样：模型槽、服务商表、工具贡献与运行贡献。
 *
 * - **`web_fetch` 总是装**：抓取不需要服务商。
 * - **`web_search` 只在搜索槽绑了档案、且推得出搜索端点时装**（判据只有 `searchServiceOf` 一处）。装一件问了必然失败的工具比
 *   没有更糟：模型会换着词反复重试直到把步数耗光。
 * - 没有提示词节（design §3.1）：要说的话都在工具描述与结果前缀里，系统提示词每轮都发，
 *   同一句话写两遍付两遍钱。守它的用例在 `test/no-prompt-section.test.ts`。
 *
 * 用户配置与代理环境由运行贡献在每轮开始时读出，放进本轮配置口袋的 `topos.web` 键；工具
 * 贡献在求值时取它。凭据不进口袋——搜索槽的绑定由平台按 owner 只交给本包的工具工厂。
 */
import {
  readSystemConfig,
  type ModelBindingSlot,
  type ResolvedModelProfile,
  type Tool,
  type ToolExtension,
} from '@topos/core';
import { runContribution, type PluginResolvedModelBinding } from '@topos/plugin-node-api';

import {
  needsSystemProxy,
  webSettingsFromExtensions,
  webSettingsOf,
  type WebSettings,
} from './config.js';
import { cachedSystemProxy, execRunner, type CommandRunner } from './system-proxy.js';
import type { AuditSink } from './events.js';
import { createFetchTool } from './fetch-tool.js';
import {
  createDeepSeekSearchProvider,
  deepSeekSearchEndpointOf,
  DEEPSEEK_PROVIDER_ID,
  type SearchEndpointProblem,
  type SearchEndpointResult,
} from './provider-deepseek.js';
import { systemLookup, type HostLookup } from './route.js';
import { routedHttp, type SearchHttp } from './routed-http.js';
import { searchRouteOptions } from './search-gateway.js';
import { createSearchTool } from './search-tool.js';
import { WEB_NAMESPACE, type WebSearchProvider } from './types.js';

export const WEB_SEARCH_MODEL_SLOT: ModelBindingSlot = {
  key: 'topos.web.search',
  label: '网页搜索',
  hint: '选择用于网页搜索的模型档案。',
  requirements: { anyOf: [{ purpose: 'chat' }] },
};

export interface ProviderInput {
  readonly binding: PluginResolvedModelBinding;
  readonly endpoint: string;
  readonly fetchImpl: SearchHttp;
  readonly audit?: AuditSink | undefined;
}

/** 一个服务商：先推端点（推不出给原因），再按端点造服务商实例。 */
export interface SearchProviderEntry {
  /** 端点推导只看档案（渠道地址），不碰密钥。 */
  readonly endpoint: (profile: ResolvedModelProfile, settings: WebSettings) => SearchEndpointResult;
  readonly create: (input: ProviderInput) => WebSearchProvider;
}

/** 服务商表：按 `topos.web.search.provider` 选，缺省 `deepseek`。 */
export const SEARCH_PROVIDERS: Readonly<Record<string, SearchProviderEntry>> = {
  [DEEPSEEK_PROVIDER_ID]: {
    endpoint: (profile, settings) =>
      deepSeekSearchEndpointOf(
        profile.baseUrl,
        settings.searchBaseUrl,
        settings.allowNonDeepseekChannel,
      ),
    create: ({ binding, endpoint, fetchImpl, audit }) =>
      createDeepSeekSearchProvider({
        endpoint,
        apiKey: binding.apiKey,
        model: binding.profile.remoteModelId,
        fetchImpl,
        ...(audit === undefined ? {} : { audit }),
      }),
  },
};

/**
 * 这一轮有没有可用的搜索服务——**装不装 `web_search` 的唯一判据**。工具贡献按它装，就绪自报
 * （`readiness.ts`）按它答「插件」页卡片，两处不各写一份。
 *
 * - `unbound`：搜索槽没绑档案（卡片上那句由平台按模型槽说，就绪自报不重复）；
 * - `unavailable`：绑了，但配置里点名的服务商不存在，或推不出端点；
 * - `ready`：端点与服务商都有。
 */
export type SearchService<B extends ProfileHolder = PluginResolvedModelBinding> =
  | { readonly kind: 'unbound' }
  | {
      readonly kind: 'unavailable';
      readonly problem: SearchEndpointProblem | 'unknown-provider';
    }
  | {
      readonly kind: 'ready';
      readonly endpoint: string;
      readonly entry: SearchProviderEntry;
      readonly binding: B;
    };

/** 判据只要档案；工具贡献交进来的是带密钥的绑定，就绪自报只交档案。 */
export interface ProfileHolder {
  readonly profile: ResolvedModelProfile;
}

export function searchServiceOf<B extends ProfileHolder>(
  binding: B | undefined,
  settings: WebSettings,
): SearchService<B> {
  if (binding === undefined) {
    return { kind: 'unbound' };
  }
  const entry = Object.hasOwn(SEARCH_PROVIDERS, settings.searchProvider)
    ? SEARCH_PROVIDERS[settings.searchProvider]
    : undefined;
  if (entry === undefined) {
    return { kind: 'unavailable', problem: 'unknown-provider' };
  }
  const result = entry.endpoint(binding.profile, settings);
  return 'endpoint' in result
    ? { kind: 'ready', endpoint: result.endpoint, entry, binding }
    : { kind: 'unavailable', problem: result.problem };
}

function networkTargetOf(endpoint: string) {
  const url = new URL(endpoint);
  const protocol = url.protocol.replace(/:$/u, '');
  const fallbackPort = protocol === 'https' ? 443 : 80;
  return {
    kind: 'network' as const,
    protocol,
    host: url.hostname,
    port: url.port === '' ? fallbackPort : Number(url.port),
  };
}

export interface WebToolDeps {
  readonly lookup?: HostLookup | undefined;
  /** 替换搜索请求的出站口子（用例）；缺省经 `routedHttp` 与抓取同一套代理与地址校验（裁决 Q2）。 */
  readonly fetchImpl?: SearchHttp | undefined;
}

/**
 * 交给 owner-bound 工具贡献的工厂：平台把本包搜索槽的绑定（可能缺席）交进来。
 *
 * 审计事件追加到本轮所在会话的日志；写不进去不影响工具结果（`tool-result.ts`）。
 */
export function webToolExtension(
  binding: PluginResolvedModelBinding | undefined,
  deps: WebToolDeps = {},
): ToolExtension {
  return ({ config, run }): readonly Tool[] => {
    const settings = webSettingsFromExtensions(config.extensions);
    const audit: AuditSink = async (event) => {
      await run.session.log.append([event]);
    };
    const signal = (): AbortSignal => run.signal;
    const route = {
      proxy: settings.proxy,
      lookup: deps.lookup ?? systemLookup,
      allowFakeIp: settings.allowFakeIp,
      pacOnly: settings.pacOnly,
    };
    const fetchTool = createFetchTool({
      options: () => route,
      signal,
      audit,
    });
    const service = searchServiceOf(binding, settings);
    if (service.kind !== 'ready') {
      return [fetchTool];
    }
    const searchTool = createSearchTool({
      provider: service.entry.create({
        binding: service.binding,
        endpoint: service.endpoint,
        fetchImpl: deps.fetchImpl ?? routedHttp(searchRouteOptions(route, settings)),
        audit,
      }),
      target: networkTargetOf(service.endpoint),
      signal,
      audit,
    });
    return [fetchTool, searchTool];
  };
}

export interface WebRunDeps {
  readonly platform?: NodeJS.Platform | undefined;
  readonly runner?: CommandRunner | undefined;
  readonly now?: (() => number) | undefined;
}

/**
 * 每轮开始时读一次用户配置与代理设置，放进配置口袋的 `topos.web`。
 *
 * 插件配置与环境变量都没给代理时才去读系统设置（`system-proxy.ts`，进程内缓存 30 秒）。
 */
export function createWebRunContribution(deps: WebRunDeps = {}) {
  return runContribution({
    async materialize(context) {
      const system = await readSystemConfig(context.workspace.process.docs);
      const userConfig = system.extensions?.[WEB_NAMESPACE];
      const env = context.environment ?? {};
      const systemProxy = needsSystemProxy(userConfig, env)
        ? await cachedSystemProxy(
            deps.platform ?? process.platform,
            deps.runner ?? execRunner,
            deps.now,
          )
        : undefined;
      return {
        extensions: { [WEB_NAMESPACE]: webSettingsOf(userConfig, env, systemProxy) },
      };
    },
  });
}

export const webRunContribution = createWebRunContribution();

export const WEB_RUN_CONTRIBUTION = 'web-runtime';
