/**
 * **没有常驻进程时读一次 Codex 额度：起一个只读额度的 `app-server`（P2-9）。**
 *
 * 与 Claude 的探测（`claude-usage-probe.ts`）同一个做法与同一条 ≥60 秒限频（限频在 `codex-quota.ts`）：
 *
 *  - 经运行时进程监督口起，与引擎会话的常驻进程同一个清单前缀 `app-server`（清单不改）；不为读额度起
 *    常驻进程，也不进任何工作区——在主目录启动。
 *  - 握手（`initialize` + `initialized`，与常驻宿主同一段代码）后只发 `account/read` 与（订阅登录时）
 *    `account/rateLimits/read`，不开 thread、不发轮次；读完即停进程树。
 */
import type { ProcessSupervisor } from '../ports.js';
import { CodexHost, declineServerRequest } from '../providers/codex-host.js';
import { unrefTimers } from '../providers/codex-thread.js';
import { readCodexQuota, type CodexQuotaReading } from './codex-quota.js';

export interface CodexQuotaProbe {
  readonly supervisor: ProcessSupervisor;
  readonly env: Readonly<Record<string, string>>;
  /** 引擎的命令名；平台据它找到已授权的可执行文件。 */
  readonly command: string;
  /** 主目录。 */
  readonly cwd: string;
}

export async function probeCodexQuota(target: CodexQuotaProbe): Promise<CodexQuotaReading> {
  const host = new CodexHost({
    ...target,
    timers: unrefTimers,
    serverRequests: declineServerRequest,
  });
  try {
    const generation = await host.open();
    return await readCodexQuota((method, params) => host.request(generation, method, params));
  } finally {
    await host.dispose();
  }
}
