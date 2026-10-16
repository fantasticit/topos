/**
 * 两件工具共用的结果收尾：`WEB_*` 码翻成 core 的工具错误码，以及审计事件的落盘。
 *
 * **失败不抛到运行时外面**（design §3.6）：本包内部一律抛 `WebError`，到工具这一层统一变成
 * 一次 `toolFailure`，正文以 `WEB_*` 码开头、接着写下一步怎么做。
 */
import type { ToolErrorCode, ToolResult } from '@topos/core';
import { toolFailure } from '@topos/core/extension';

import type { AuditSink } from './events.js';
import { WebError, type WebErrorCode } from './types.js';
import type { SessionEvent } from '@topos/core';

/**
 * `WEB_*` 码落到 core 哪一档（`loop/failure.ts` 按它决定计不计失败预算）。
 *
 * URL 写错、跨站跳转：模型改一下入参就对，归 `invalid-input`。内网与 fake-ip 拦截取决于
 * 这台机器的网络，换 URL 未必有用，归 `external-tool-failed`，让失败预算刹得住车。
 */
const TOOL_CODES: Readonly<Record<WebErrorCode, ToolErrorCode>> = {
  WEB_INVALID_URL: 'invalid-input',
  WEB_REDIRECT_BLOCKED: 'invalid-input',
  WEB_BLOCKED_URL: 'external-tool-failed',
  WEB_UNSUPPORTED_CONTENT_TYPE: 'external-tool-failed',
  WEB_FETCH_TOO_LARGE: 'external-tool-failed',
  WEB_PROVIDER_CREDENTIAL_MISSING: 'external-tool-failed',
  WEB_FETCH_TIMEOUT: 'timeout',
  WEB_ABORTED: 'external-tool-unavailable',
  WEB_PROVIDER_ERROR: 'external-tool-unavailable',
};

/** 任意错误 → `WebError`。本包之外抛来的一律算服务商错误。 */
export function webErrorOf(error: unknown): WebError {
  if (error instanceof WebError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new WebError('WEB_PROVIDER_ERROR', `请求失败（${message}）。稍后重试。`);
}

export function webFailure(error: WebError): ToolResult {
  return toolFailure(TOOL_CODES[error.code], `${error.code}：${error.message}`);
}

/**
 * 落一条审计事件。**审计写不进去不改变工具结果**：抓取已经发生了，把它报成失败会让模型
 * 以为没抓到而重抓一次；日志写不进去这件事由日志自己的错误路径负责。
 */
export async function recordAudit(
  audit: AuditSink | undefined,
  event: SessionEvent,
): Promise<void> {
  if (audit === undefined) {
    return;
  }
  try {
    await audit(event);
  } catch {
    // 见函数注释：审计失败不回传给模型。
  }
}
