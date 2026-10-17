/**
 * 就绪自报（平台通用口子 `declares.readiness`，`openspec/changes/topos-plugin-readiness-status`）：
 * 「插件」页列插件时平台调它，把「还差什么」并进卡片的「已启用，但……」。
 *
 * **判据与装工具共用 `searchServiceOf`**（`runtime.ts`）：那里说 `web_search` 不装，这里才答
 * 「差一件配置」，两处不各写一份。只读用户级配置，不发任何网络请求，也不读系统代理——代理与
 * 装不装 `web_search` 无关。
 *
 * 搜索槽没绑档案时答就绪：卡片上那句「尚未指定『网页搜索』……」由平台按模型槽说，这里再说一遍
 * 就是同一件事出现两次（`rules/ux-design-principles.md`）。
 */
import { boundModelProfile, readSystemConfig } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { webSettingsOf } from './config.js';
import {
  searchServiceOf,
  WEB_SEARCH_MODEL_SLOT,
  type ProfileHolder,
  type SearchService,
} from './runtime.js';
import { WEB_NAMESPACE } from './types.js';

export const WEB_READINESS_METHOD = 'web.readiness';

/** 选的档案不属于 DeepSeek 渠道（也没有经确认的端点覆盖）。 */
export const WEB_SEARCH_UNSUPPORTED_CHANNEL =
  '「网页搜索」选用的模型档案不属于 DeepSeek 渠道，目前只有 DeepSeek 渠道提供网页搜索，因此「搜索网页」不会出现，「抓取网页」不受影响。请在本插件的「配置」中为「网页搜索」改选一个 DeepSeek 渠道的模型档案。';

/** 用户配置文件的位置（缺省用户目录），两句「设置无效」共用。 */
const CONFIG_FILE_HINT = '用户配置文件 config.json（缺省位于用户主目录下的 .topos 文件夹）';

/** 配置文件里的搜索端点覆盖不是 https 地址。 */
export const WEB_SEARCH_INVALID_ENDPOINT = `${CONFIG_FILE_HINT}中网页访问的搜索端点（topos.web 下的 search.baseUrl）不是 https 地址，因此「搜索网页」不会出现，「抓取网页」不受影响。请将其改为 https 地址或删除该项，然后重新打开「插件」页。`;

/** 配置文件里点名了不存在的搜索服务商。 */
export const WEB_SEARCH_UNKNOWN_PROVIDER = `${CONFIG_FILE_HINT}中网页访问的搜索服务商（topos.web 下的 search.provider）无法识别，目前只支持 deepseek，因此「搜索网页」不会出现，「抓取网页」不受影响。请将其改为 deepseek 或删除该项，然后重新打开「插件」页。`;

type SearchProblem = Extract<SearchService<ProfileHolder>, { kind: 'unavailable' }>['problem'];

const NEEDS_CONFIG: Readonly<Record<SearchProblem, string>> = {
  'unsupported-channel': WEB_SEARCH_UNSUPPORTED_CHANNEL,
  'invalid-override': WEB_SEARCH_INVALID_ENDPOINT,
  'unknown-provider': WEB_SEARCH_UNKNOWN_PROVIDER,
};

export type WebReadiness =
  { readonly ready: true } | { readonly ready: false; readonly needsConfig: string };

export function webReadinessOf(service: SearchService<ProfileHolder>): WebReadiness {
  if (service.kind !== 'unavailable') {
    return { ready: true };
  }
  return { ready: false, needsConfig: NEEDS_CONFIG[service.problem] };
}

async function handleReadiness(context: PluginControlContext): Promise<WebReadiness> {
  if (context.runtime === undefined) {
    // 拿不到配置存储就不知道；抛出去，平台按「不知道」处理，不答一个假的就绪。
    throw new ControlError(
      'PLUGIN_RUNTIME_UNAVAILABLE',
      '当前宿主没有提供插件配置存储，无法检查网页搜索配置。',
    );
  }
  const system = await readSystemConfig(context.runtime.docs);
  // 本包是这个槽在清单里声明的 owner。用与平台「可用指派」同一个解析（缺渠道或缺凭据的旧绑定
  // 视为未指派），但只留档案往下传：判据只看渠道地址，密钥不进 `searchServiceOf`。
  const profile = boundModelProfile(system.models, WEB_SEARCH_MODEL_SLOT.key)?.profile;
  const settings = webSettingsOf(system.extensions?.[WEB_NAMESPACE], {});
  return webReadinessOf(searchServiceOf(profile === undefined ? undefined : { profile }, settings));
}

export const webReadinessControl = controlContribution([WEB_READINESS_METHOD], handleReadiness);
