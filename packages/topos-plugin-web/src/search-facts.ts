/**
 * 从用户级模型文档里取「网页搜索」槽的事实——配置页与就绪自报共用这一段（裁决 Q1，design §六）。
 *
 * **对 owner-bound 约定的有意例外，边界在这里落地**：只解析本插件清单声明的那一个槽（`WEB_SEARCH_MODEL_SLOT`），
 * 解析用 core 的 `boundModelProfile`（与平台「可用指派」同一判据：缺渠道、Bearer 渠道缺密钥的旧绑定视为未指派）；
 * 往外交的只有档案显示名、渠道显示名、档案本身（判据只看渠道地址）与「密钥是否为空」这一个布尔。
 * 密钥串在本函数里读到即止，不进返回值。
 */
import { boundModelProfile, type ModelProfileDoc } from '@topos/core';

import type { WebSettings } from './config.js';
import { searchServiceOf, WEB_SEARCH_MODEL_SLOT } from './runtime.js';
import { searchStatusOf, type SearchBindingFacts } from './search-status.js';
import type { SearchStatusView } from './settings-contract.js';
import { isDeepSeekChannel } from './provider-deepseek.js';

export interface SearchSlotFacts {
  readonly binding?: SearchBindingFacts | undefined;
  readonly profileName?: string | undefined;
  readonly channelName?: string | undefined;
}

export function searchSlotFactsOf(models: ModelProfileDoc): SearchSlotFacts {
  const bound = boundModelProfile(models, WEB_SEARCH_MODEL_SLOT.key);
  if (bound === undefined) {
    return {};
  }
  const channel = models.channels.find((one) => one.id === bound.profile.channelId);
  return {
    binding: { profile: bound.profile, credentialMissing: bound.apiKey.trim() === '' },
    profileName: bound.profile.displayName,
    ...(channel === undefined ? {} : { channelName: channel.displayName }),
  };
}

function hostOf(endpoint: string): string {
  return new URL(endpoint).host;
}

/** 配置页「搜索服务」状态行要的那一份。 */
export function searchStatusViewOf(
  facts: SearchSlotFacts,
  settings: WebSettings,
): SearchStatusView {
  const kind = searchStatusOf(facts.binding, settings);
  const service = searchServiceOf(facts.binding, settings);
  return {
    kind,
    ...(facts.profileName === undefined ? {} : { profileName: facts.profileName }),
    ...(facts.channelName === undefined ? {} : { channelName: facts.channelName }),
    ...(service.kind === 'ready' && kind.startsWith('ready-')
      ? { endpointHost: hostOf(service.endpoint) }
      : {}),
    deepSeekChannel:
      facts.binding !== undefined && isDeepSeekChannel(facts.binding.profile.baseUrl),
  };
}
