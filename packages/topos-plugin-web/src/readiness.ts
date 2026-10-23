/**
 * 就绪自报（平台通用口子 `declares.readiness`，`openspec/changes/topos-plugin-readiness-status`）：
 * 「插件」页列插件时平台调它，把「还差什么」并进卡片的「已启用，但……」。
 *
 * **判据与配置页「搜索服务」状态行同一个枚举**（`search-status.ts` 的 `searchStatusOf`，它又建在装不装
 * `web_search` 的唯一判据 `searchServiceOf` 上），三处不各写一份（`openspec/changes/topos-web-config-ui` §2.2）。
 * 句子的下一步指向卡片上的「配置」——端点与服务商都能在配置页里改。只读用户级配置，不发任何网络请求，也不读系统代理——代理与
 * 装不装 `web_search` 无关。
 *
 * 搜索槽没绑档案时答就绪：卡片上那句「尚未指定『网页搜索』……」由平台按模型槽说，这里再说一遍
 * 就是同一件事出现两次（`control/rules/ux-design-principles.md`）。
 */
import { readSystemConfig } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { webSettingsOf } from './config.js';
import { searchSlotFactsOf } from './search-facts.js';
import { searchStatusOf } from './search-status.js';
import type { SearchStatusKind } from './settings-contract.js';
import { WEB_NAMESPACE } from './types.js';

export const WEB_READINESS_METHOD = 'web.readiness';

/** 卡片上的下一步都指向同一行上的「配置」按钮（二级页里有对应的那一项）。 */
const OPEN_SETTINGS = '请点击本卡片上的「配置」';
const SEARCH_HIDDEN = '因此「搜索网页」不会出现，「抓取网页」不受影响。';

/** 选的档案不属于 DeepSeek 渠道（也没有填写搜索端点）。 */
export const WEB_SEARCH_UNSUPPORTED_CHANNEL = `「网页搜索」选用的模型档案不属于 DeepSeek 渠道，目前只有 DeepSeek 渠道提供网页搜索，${SEARCH_HIDDEN}${OPEN_SETTINGS}，为「网页搜索」改选一个 DeepSeek 渠道的模型档案，或填写该渠道网关提供的搜索端点并确认。`;

/** 非 DeepSeek 渠道填了端点，但还没确认允许把该渠道的密钥发往端点。 */
export const WEB_SEARCH_CONFIRM_REQUIRED = `已填写搜索端点，但尚未确认允许将「网页搜索」所选渠道的密钥发送到该端点，${SEARCH_HIDDEN}${OPEN_SETTINGS}，在「搜索服务」一节勾选确认并保存。`;

/** 搜索端点不是 https 地址（DeepSeek 渠道：没有改用默认端点）。 */
export const WEB_SEARCH_INVALID_ENDPOINT = `网页访问设置中的搜索端点不是 https 地址，且没有改用默认端点，${SEARCH_HIDDEN}${OPEN_SETTINGS}，将搜索端点改为 https 地址，或清空以使用默认端点。`;

/** 搜索端点不是 https 地址（其他渠道：没有默认端点可回落）。 */
export const WEB_SEARCH_INVALID_ENDPOINT_OTHER = `网页访问设置中的搜索端点不是 https 地址，${SEARCH_HIDDEN}${OPEN_SETTINGS}，将搜索端点改为 https 地址；该渠道没有默认端点，清空后网页搜索仍不可用。`;

/** 配置文件里点名了不存在的搜索服务商。 */
export const WEB_SEARCH_UNKNOWN_PROVIDER = `网页访问设置中指定的搜索服务无法识别，${SEARCH_HIDDEN}${OPEN_SETTINGS}，在「搜索服务」一节点击「恢复默认搜索服务」。`;

/** 所选档案的渠道没有密钥（无鉴权渠道）：工具装着，但每次调用都会失败。 */
export const WEB_SEARCH_CREDENTIAL_MISSING =
  '「网页搜索」选用的模型档案所在渠道设置为无需认证、没有密钥，网页搜索无法发出请求，「抓取网页」不受影响。请在「设置 → 模型」中编辑该渠道，将「认证方式」改为「Bearer API Key」并填写 API Key，或点击本卡片上的「配置」改选其他模型档案。';

const NEEDS_CONFIG: Readonly<Record<SearchStatusKind, string | undefined>> = {
  // 未指定由平台按模型槽说（「尚未指定『网页搜索』……」），这里再说一遍就是同一件事出现两次。
  unbound: undefined,
  'provider-unknown': WEB_SEARCH_UNKNOWN_PROVIDER,
  'credential-missing': WEB_SEARCH_CREDENTIAL_MISSING,
  'endpoint-invalid-deepseek': WEB_SEARCH_INVALID_ENDPOINT,
  'endpoint-invalid-other': WEB_SEARCH_INVALID_ENDPOINT_OTHER,
  'channel-unsupported': WEB_SEARCH_UNSUPPORTED_CHANNEL,
  'confirm-required': WEB_SEARCH_CONFIRM_REQUIRED,
  'ready-default': undefined,
  'ready-override': undefined,
  'ready-other-channel': undefined,
};

export type WebReadiness =
  { readonly ready: true } | { readonly ready: false; readonly needsConfig: string };

export function webReadinessOf(kind: SearchStatusKind): WebReadiness {
  const needsConfig = NEEDS_CONFIG[kind];
  return needsConfig === undefined ? { ready: true } : { ready: false, needsConfig };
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
  // 与配置页同一段解析（`search-facts.ts`）：只取本插件那一个槽，密钥只化成「是否为空」。
  const facts = searchSlotFactsOf(system.models);
  const settings = webSettingsOf(system.extensions?.[WEB_NAMESPACE], {});
  return webReadinessOf(searchStatusOf(facts.binding, settings));
}

export const webReadinessControl = controlContribution([WEB_READINESS_METHOD], handleReadiness);
