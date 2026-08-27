/**
 * 工具执行前的**两道闸**：子进程预算与写锁。
 *
 * 从 `host.ts` 搬出来的，因为那份文件顶着 `max-lines` 的 500 行硬顶；但这一摊本来
 * 也自成一件事——它只认识两本账（`subprocessBudget`、`writeLocks`）与一个路径解析器，
 * 一个字节的会话、运行、传输都不碰。
 *
 * 两道闸的**次序有意义**：预算那道先判，因为它是"这次调用压根不许发生"；写锁那道
 * 判的是"这个文件此刻归别人"，两者的替代结果不一样（前者告诉模型稍后重试，后者
 * 告诉它这个文件正忙）。
 */
import { TOOLS_PRE_EXECUTE, type ToolPreDecision, type ToolPreExecutePayload } from '@topos/core';

import { PROCESS_TOOLS, quotaToolResult } from './budget.js';
import type { ToposHost } from './host.js';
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

/** 这次运行属于哪条会话。派生运行（子代理、成员）不在表里，答不出就是 `undefined`。 */
function sessionIdOfRun(host: ToposHost, runId: string): string | undefined {
  return host.sessions.list().find((session) => session.run?.runId === runId)?.sessionId;
}
