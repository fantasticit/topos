/**
 * `web_fetch`：抓一个 HTTP(S) 网页，返回正文（HTML 转成 Markdown）。
 *
 * 输出（design §3.5）：
 *
 * ```
 * 已抓取 {最终 URL}（HTTP {状态码}）
 *
 * {untrustedContentNote()}
 *
 * {正文}
 *
 * （内容已截断。……）   ← 仅截断时
 * ```
 *
 * 正文最多 10 万字符，整段最多 20 万字符。超过上下文插件的溢出阈值时由那条策略转存，
 * 本工具不自己截第二道。
 */
import type { ApprovalMatcher, Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, untrustedContentNote } from '@topos/core/extension';

import { htmlToMarkdown } from './convert.js';
import { fetchAuditEvent, type AuditSink, type FetchAudit } from './events.js';
import { fetchPage, type FetchOptions, type FetchedPage } from './fetch.js';
import { recordAudit, webErrorOf, webFailure } from './tool-result.js';
import { WEB_FETCH_TOOL_NAME, WebError } from './types.js';

export const MAX_BODY_CHARS = 100_000;
export const MAX_OUTPUT_CHARS = 200_000;
export const TRUNCATED_NOTE = '（内容已截断。抓取更具体的 URL 或章节可得全文。）';

const DESCRIPTION =
  '抓取一个 http(s) 网页，返回解码后的正文（HTML 转为 Markdown）。' +
  '只能抓公网地址；跳转到其他站点时返回新地址，需要的话对新地址再调用一次。' +
  '回答里用到其中内容时，把该 URL 写成 Markdown 链接。';

const SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    url: { type: 'string', description: '要抓取的完整 http(s) 地址。' },
  },
  required: ['url'],
};

/** 审批目标：协议 + 主机 + 端口。URL 解析不了时不给，退回按整次调用审批。 */
export function fetchTarget(input: unknown): ApprovalMatcher | undefined {
  const raw = stringField(input, 'url');
  if (raw === undefined) {
    return undefined;
  }
  try {
    const url = new URL(raw);
    const protocol = url.protocol.replace(/:$/u, '');
    const fallbackPort = protocol === 'https' ? 443 : 80;
    const port = url.port === '' ? fallbackPort : Number(url.port);
    return { kind: 'network', protocol, host: url.hostname.replace(/^\[(.*)\]$/u, '$1'), port };
  } catch {
    return undefined;
  }
}

async function bodyOf(
  page: FetchedPage,
  signal: AbortSignal | undefined,
): Promise<{ readonly text: string; readonly truncated: boolean }> {
  const converted =
    page.kind === 'html'
      ? await htmlToMarkdown(page.text, { signal })
      : { text: page.text.trim(), truncated: false };
  const truncated = page.truncated || converted.truncated;
  return converted.text.length > MAX_BODY_CHARS
    ? { text: converted.text.slice(0, MAX_BODY_CHARS), truncated: true }
    : { text: converted.text, truncated };
}

/** 渲染给模型的那一段。取消时以取消原因拒绝。 */
export async function renderPage(page: FetchedPage, signal?: AbortSignal): Promise<string> {
  const body = await bodyOf(page, signal);
  const parts = [
    `已抓取 ${page.url}（HTTP ${String(page.status)}）`,
    untrustedContentNote(),
    body.text,
    ...(body.truncated ? [TRUNCATED_NOTE] : []),
  ];
  const output = parts.join('\n\n');
  return output.length > MAX_OUTPUT_CHARS
    ? `${output.slice(0, MAX_OUTPUT_CHARS - TRUNCATED_NOTE.length - 2)}\n\n${TRUNCATED_NOTE}`
    : output;
}

export interface FetchToolDeps {
  readonly options: () => FetchOptions;
  readonly signal: () => AbortSignal;
  readonly audit?: AuditSink | undefined;
}

function auditOf(url: string, outcome: FetchedPage | WebError): FetchAudit {
  if (outcome instanceof WebError) {
    return { url, code: outcome.code };
  }
  return {
    url,
    finalUrl: outcome.url,
    status: outcome.status,
    bytes: outcome.bytes,
    truncated: outcome.truncated,
  };
}

export function createFetchTool(deps: FetchToolDeps): Tool {
  return {
    name: WEB_FETCH_TOOL_NAME,
    kind: 'read',
    uiPresentation: {
      title: '抓取网页',
      tone: 'cyan',
      icon: 'download',
      summary: { from: 'input', fields: ['url'] },
    },
    description: DESCRIPTION,
    inputSchema: SCHEMA,
    security: { effect: 'external', networkAccess: 'read', target: fetchTarget },
    async execute(input: unknown, _context: ToolContext): Promise<ToolResult> {
      const url = stringField(input, 'url');
      if (url === undefined || url.trim() === '') {
        return webFailure(new WebError('WEB_INVALID_URL', 'url 必须是非空字符串。'));
      }
      let page: FetchedPage;
      try {
        page = await fetchPage(url.trim(), deps.signal(), deps.options());
      } catch (error) {
        const failure = webErrorOf(error);
        await recordAudit(deps.audit, fetchAuditEvent(auditOf(url, failure)));
        return webFailure(failure);
      }
      await recordAudit(deps.audit, fetchAuditEvent(auditOf(url, page)));
      try {
        return { ok: true, output: await renderPage(page, deps.signal()) };
      } catch {
        return webFailure(new WebError('WEB_ABORTED', '抓取被取消。'));
      }
    },
  };
}
