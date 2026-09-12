/**
 * 工具执行前的**三道闸**：本机网页接管、子进程预算与写锁。
 *
 * 从 `host.ts` 搬出来的，因为那份文件顶着 `max-lines` 的 500 行硬顶；但这一摊本来
 * 也自成一件事——它只认识几本宿主自己的账，一个字节的传输都不碰。
 *
 * ## 三道闸的次序有意义
 *
 *  1. **本机网页接管排在最前**。它把这次调用换成一个"根本不起子进程"的结果，因此不该
 *     被预算那道拦住——预算满时的正确答案是"这次打开仍然接管，只是没起进程"，而不是
 *     让模型稍后重试一次它本来就不必执行的命令。
 *  2. **预算**：这次调用压根不许发生。
 *  3. **写锁**：这个文件此刻归别人。
 *
 * 后两者的替代结果不一样（前者告诉模型稍后重试，后者告诉它这个文件正忙），因此各说各的。
 */
import { TOOLS_PRE_EXECUTE, type ToolPreDecision, type ToolPreExecutePayload } from '@topos/core';

import { PROCESS_TOOLS, quotaToolResult } from './budget.js';
import type { ToposHost } from './host.js';
import { localPageOpen } from '@topos/core/protocol';

import { openedInPreviewResult } from './local-page-open.js';
import { decideWriteLock, pathOfInput } from './write-lock.js';

/** 把两道闸挂到工具执行前的那个拦截点上。宿主构造时调一次。 */
export function wireToolGates(host: ToposHost): void {
  host.process.registry.events.use(TOOLS_PRE_EXECUTE, (payload, next) =>
    gateTool(host, payload, next),
  );
}

async function gateTool(
  host: ToposHost,
  payload: ToolPreExecutePayload,
  next: () => Promise<ToolPreDecision>,
): Promise<ToolPreDecision> {
  const sessionId = sessionIdOfRun(host, payload.runId);
  /*
   * **没人看着就不接管。** 接管意味着命令不执行、网页改在预览区里画，而画它的前提是
   * 有一个预览区在。没有的话结局是命令被吞掉、网页哪儿都不出现，而模型被告知"用户当前
   * 可以看到它"——比改动前更糟（那时浏览器至少真的弹出来了）。这一档照旧执行。
   */
  const page =
    sessionId === undefined || !host.hasViewer(sessionId) ? undefined : localPageOf(payload);
  if (page !== undefined && sessionId !== undefined) {
    host.emitPreview(sessionId, page.url);
    return { kind: 'substitute', result: openedInPreviewResult(page.url) };
  }
  if (PROCESS_TOOLS.has(payload.call.name) && host.subprocessBudget.full) {
    return { kind: 'substitute', result: quotaToolResult() };
  }
  const rawPath = pathOfInput(payload.input);
  let realpath: string | undefined;
  if (rawPath !== undefined && sessionId !== undefined) {
    try {
      realpath = host.process.pathResolver.realpath(rawPath);
    } catch {
      // 解析不了就按原样判：那多半是一个还不存在的文件，而写锁认的就是这个字符串。
      realpath = rawPath;
    }
  }
  if (sessionId !== undefined) {
    const decision = decideWriteLock({
      toolName: payload.call.name,
      sessionId,
      realpath,
      locks: host.writeLocks,
    });
    if (decision.kind !== 'proceed') {
      return decision;
    }
  }
  return next();
}

/**
 * 这次调用是不是一次"去开本机网页"。
 *
 * **只认命令类工具**：`localPageOpen` 读的是 `input.command`，而那一格只有命令工具有。
 * **派生运行（子代理、成员）不接管**——上面那个 `sessionId` 答不出来，也就没有一条会话
 * 的预览区可以放它；那一档照旧执行，与今天一样。
 */
function localPageOf(payload: ToolPreExecutePayload) {
  if (!PROCESS_TOOLS.has(payload.call.name)) {
    return undefined;
  }
  const input = payload.input;
  const command =
    typeof input === 'object' && input !== null
      ? (input as { command?: unknown }).command
      : undefined;
  return typeof command === 'string' ? localPageOpen(command) : undefined;
}

/** 这次运行属于哪条会话。派生运行（子代理、成员）不在表里，答不出就是 `undefined`。 */
function sessionIdOfRun(host: ToposHost, runId: string): string | undefined {
  return host.sessions.list().find((session) => session.run?.runId === runId)?.sessionId;
}
