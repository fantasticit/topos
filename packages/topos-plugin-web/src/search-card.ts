/**
 * `web_search` 的结果卡（`openspec/changes/topos-web-config-ui` S-WEB-08、design §3.1）。
 *
 * 走平台的吸收原语（先例 `@topos/plugin-work` 的 `tool-cards.ts`）：搜索收尾后本插件写一条**会话扩展事件**并封存
 * 描述符（`uiPresentation: descriptor`，`modelProjection: none`，不进模型），`key: tool:<callId>` +
 * `absorbsToolCallId` 让平台用它替换同一 owner 的那张通用工具卡；同时发一帧实时帧。回放只读封存描述符。
 *
 * **数据不来自工具输出正文**：执行前拦截点登记「入参对象 → 调用标识」，工具收尾时按入参对象写结构化结果
 * （`search-capture.ts`），执行后拦截点按调用标识取回。取不到、或写不进去，一律保留通用工具行、不改工具结局。
 *
 * 卡片内容（裁决 Q4）：只列来源——标题链接 + 「域名 · 发布日期」；不放来源摘要句、服务商摘要回答，也不放写给
 * 模型的前缀与引用要求。失败按插件私有的失败类别给三段式说明，不出现错误码。
 */
import type { Disposer, RunInterceptor, RunInterceptorContext, SessionEvent } from '@topos/core';
import { TOOLS_POST_EXECUTE, TOOLS_PRE_EXECUTE, combineDisposers } from '@topos/core';
import {
  PRESENTATION_FIELD,
  type DisplayBlock,
  type ExtensionDisplay,
} from '@topos/core/extension';
import { unknownAgentEvent, type AgentEvent } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-node-api';

import { takeSearchCapture, type SearchCapture } from './search-capture.js';
import { hostOf, linkLabelOf, linkTargetOf } from './search-tool.js';
import {
  WEB_PLUGIN_ID,
  WEB_SEARCH_TOOL_NAME,
  type SearchFailureReason,
  type WebSource,
} from './types.js';

export const WEB_SEARCH_CARD_EVENT = pluginEventType(WEB_PLUGIN_ID, 'search-card');
export const WEB_SEARCH_CARD_INTERCEPTOR = 'web-search-card';
/** 插件拦截器区间的下界（core `PLUGIN_INTERCEPTOR_ORDER_RANGE`）：最贴近工具执行的一层。 */
const CARD_INTERCEPTOR_ORDER = 100;

/** 描述符正文 4000 字上限（界面解码时截断）：列表留出余量，超出的条目不列并在末尾说明。 */
const BODY_BUDGET = 3_600;
const TITLE_LIMIT = 80;
const SETTINGS_PLACE = '「插件」页中「网页访问」的「配置」';

/** 失败说明：发生了什么 + 为什么 + 下一步。表只住在本插件里。 */
export const SEARCH_FAILURE_TEXT: Readonly<Record<SearchFailureReason, string>> = {
  'credential-missing': `网页搜索未完成。为网页搜索选用的模型档案所在渠道设置为无需认证、没有密钥。请在「设置 → 模型」中编辑该渠道，将「认证方式」改为「Bearer API Key」并填写 API Key，或在${SETTINGS_PLACE}中改选其他模型档案。`,
  'credential-rejected': `网页搜索未完成。搜索服务拒绝了该渠道的密钥。请在「设置 → 模型」中更新该渠道的密钥，或在${SETTINGS_PLACE}中改选其他模型档案。`,
  'service-error': `网页搜索未完成。搜索服务返回了错误状态。请稍后重试；如果持续出现，请检查${SETTINGS_PLACE}中的搜索端点。`,
  'unrecognized-response': `网页搜索未完成。搜索服务的返回内容无法识别，该端点可能不提供网页搜索。请检查${SETTINGS_PLACE}中的搜索端点与所选模型档案。`,
  'endpoint-blocked': `网页搜索未完成。搜索端点指向本机或其他受保护的地址，出于安全考虑不会连接。请在${SETTINGS_PLACE}中将搜索端点改为公网地址，或 10.x、172.16–31.x、192.168.x 段的企业内网地址。`,
  'fake-ip': `网页搜索未完成。本机把搜索服务的地址解析到了代理软件的 fake-ip 地址段，直接连接无法访问。请在${SETTINGS_PLACE}的「网络连接」一节填写代理地址，或开启「兼容代理软件的 fake-ip 模式」。`,
  timeout: '网页搜索未完成。搜索服务在 30 秒内没有返回。请稍后重试。',
  network: `网页搜索未完成。无法连接到搜索服务。请检查网络连接与${SETTINGS_PLACE}中的代理设置后重试。`,
  cancelled: '网页搜索已取消，没有返回结果。',
};

function isWebLink(url: string): boolean {
  try {
    const protocol = new URL(url).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** 来自服务商回包的纯文字进 Markdown 前转义，免得借图片、链接语法塞东西进卡片。 */
function plain(text: string, limit: number): string {
  return linkLabelOf(text, limit).replace(/[\\`*_{}()#+!|<>~-]/gu, (char) => `\\${char}`);
}

function sourceLines(index: number, source: WebSource, withLink: boolean): string {
  const host = plain(hostOf(source.url), TITLE_LIMIT);
  const label = linkLabelOf(source.title ?? hostOf(source.url), TITLE_LIMIT);
  // 只有网页地址做成链接：服务商回包里的其他协议（脚本、文件）不给点。
  const head =
    withLink && isWebLink(source.url)
      ? `[${label}](${linkTargetOf(source.url)})`
      : plain(label, TITLE_LIMIT);
  const date = source.publishedAt === undefined ? '' : ` · ${plain(source.publishedAt, 40)}`;
  return `${String(index + 1)}. ${head}  \n   ${host}${date}`;
}

/** 来源编号列表；超出正文预算或服务商已截断时，末尾说明只保留了前几条。 */
function sourceList(sources: readonly WebSource[], truncated: boolean): string {
  const lines: string[] = [];
  let used = 0;
  for (const [index, source] of sources.entries()) {
    // 地址长得放不下时退成不带链接的一行，免得第一条就超预算、列表为空。
    const linked = sourceLines(index, source, true);
    const line = linked.length > BODY_BUDGET / 2 ? sourceLines(index, source, false) : linked;
    if (used + line.length > BODY_BUDGET) {
      break;
    }
    lines.push(line);
    used += line.length + 1;
  }
  const shown = lines.length;
  return shown < sources.length || truncated
    ? `${lines.join('\n')}\n\n结果较多，此处只保留了前 ${String(shown)} 条。`
    : lines.join('\n');
}

function base(callId: string, capture: SearchCapture) {
  return {
    title: '搜索网页',
    icon: 'search',
    tone: 'cyan',
    key: `tool:${callId}`,
    absorbsToolCallId: callId,
    initiallyExpanded: false,
    queries: capture.queries.join('、'),
  };
}

/** 一次搜索的结果卡描述符。 */
export function searchCardDisplayOf(callId: string, capture: SearchCapture): ExtensionDisplay {
  const { queries, ...head } = base(callId, capture);
  if (capture.kind === 'failed') {
    const cancelled = capture.reason === 'cancelled';
    const blocks: DisplayBlock[] = [
      { kind: 'text', format: 'callout', text: SEARCH_FAILURE_TEXT[capture.reason] },
    ];
    return {
      ...head,
      summary: queries,
      status: cancelled ? 'stopped' : 'failed',
      state: cancelled ? '已取消' : '失败',
      blocks,
    };
  }
  if (capture.sources.length === 0) {
    return { ...head, summary: `${queries} · 未找到结果` };
  }
  return {
    ...head,
    summary: `${queries} · ${String(capture.sources.length)} 个来源`,
    blocks: [
      { kind: 'text', format: 'markdown', text: sourceList(capture.sources, capture.truncated) },
    ],
  };
}

/** 封存描述符的会话事件：回放只读它，不查询在线插件；不进模型。 */
export function searchCardEvent(callId: string, display: ExtensionDisplay): SessionEvent {
  return {
    type: 'extension',
    extType: WEB_SEARCH_CARD_EVENT,
    payload: { callId },
    modelProjection: { version: 1, kind: 'none' },
    uiPresentation: { version: 1, kind: 'descriptor', descriptor: display },
  };
}

function liveFrameOf(display: ExtensionDisplay): AgentEvent {
  return unknownAgentEvent(WEB_SEARCH_CARD_EVENT, {
    type: WEB_SEARCH_CARD_EVENT,
    [PRESENTATION_FIELD]: display,
  });
}

/** 挂到一次运行：执行前登记入参对象，执行后取结构化结果发卡。返回撤销句柄。 */
export const webSearchCardInterceptor: RunInterceptor = Object.freeze({
  id: WEB_SEARCH_CARD_INTERCEPTOR,
  order: CARD_INTERCEPTOR_ORDER,
  attach({ run, config }: RunInterceptorContext): Disposer {
    const bus = run.session.workspace.process.registry.events;
    const inputs = new Map<string, unknown>();
    const ours = (payload: { readonly runId: string; readonly call: { readonly name: string } }) =>
      payload.runId === run.runId && payload.call.name === WEB_SEARCH_TOOL_NAME;
    const pre = bus.use(TOOLS_PRE_EXECUTE, async (payload, next) => {
      if (ours(payload)) {
        inputs.set(payload.call.callId, payload.input);
      }
      return next();
    });
    const post = bus.use(TOOLS_POST_EXECUTE, async (payload, next) => {
      const outcome = await next();
      if (!ours(payload)) {
        return outcome;
      }
      const callId = payload.call.callId;
      const input = inputs.get(callId);
      inputs.delete(callId);
      const capture = takeSearchCapture(input);
      if (capture === undefined) {
        return outcome;
      }
      try {
        const display = searchCardDisplayOf(callId, capture);
        await run.session.log.append([searchCardEvent(callId, display)]);
        config.events?.(liveFrameOf(display));
      } catch {
        // 结果卡只是一层呈现：发不出来就保留通用工具行，不改变工具的结局。
      }
      return outcome;
    });
    return combineDisposers(pre, post);
  },
});
