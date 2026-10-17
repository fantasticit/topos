/**
 * 「搜索服务」状态行的十档判定（`openspec/changes/topos-web-config-ui` design §2.2）。
 *
 * **不另写判据**：先问装不装 `web_search` 的唯一判据 `searchServiceOf`（`runtime.ts`），再只用两件事细分它的结论——
 * 渠道是不是 DeepSeek（`isDeepSeekChannel`，端点推导自己也用它）与「密钥是否为空」。配置页与就绪自报读的都是这里。
 *
 * 判档次序随 `searchServiceOf`：先「未指定」，再「服务商无法识别」，然后才看密钥与端点（design §六「与 #273 的衔接」）。
 */
import type { ResolvedModelProfile } from '@topos/core';

import type { WebSettings } from './config.js';
import { isDeepSeekChannel } from './provider-deepseek.js';
import { searchServiceOf } from './runtime.js';
import type { SearchStatusKind } from './settings-contract.js';

/**
 * 判档要的事实：档案（只看渠道地址）与「密钥是否为空」这一个布尔。**密钥串本身不进来**（裁决 Q1 的边界）。
 */
export interface SearchBindingFacts {
  readonly profile: ResolvedModelProfile;
  readonly credentialMissing: boolean;
}

export function searchStatusOf(
  binding: SearchBindingFacts | undefined,
  settings: WebSettings,
): SearchStatusKind {
  const service = searchServiceOf(binding, settings);
  if (service.kind === 'unbound' || binding === undefined) {
    return 'unbound';
  }
  if (service.kind === 'unavailable' && service.problem === 'unknown-provider') {
    return 'provider-unknown';
  }
  if (binding.credentialMissing) {
    return 'credential-missing';
  }
  const deepSeek = isDeepSeekChannel(binding.profile.baseUrl);
  if (service.kind === 'ready') {
    if (!deepSeek) {
      return 'ready-other-channel';
    }
    return settings.searchBaseUrl === undefined ? 'ready-default' : 'ready-override';
  }
  if (service.problem === 'invalid-override') {
    return deepSeek ? 'endpoint-invalid-deepseek' : 'endpoint-invalid-other';
  }
  return settings.searchBaseUrl === undefined ? 'channel-unsupported' : 'confirm-required';
}
