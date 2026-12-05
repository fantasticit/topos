/**
 * 用户运行时里每个引擎一份额度（Claude Code P2-10、Codex P2-9）。与引擎会话共用同一个运行时进程
 * 监督口：Claude 会话的 Query 经 `claudeQueries` 报进来；Codex 常驻宿主的账号推送与退役经
 * `codexAccount` 报进来，读取先问常驻宿主；两边没有活动进程时的探测也经同一个监督口起。
 */
import type { PluginSourceQuotaSnapshot } from '@topos/plugin-contract';

import { externalEngineOf } from '../engine/engines.js';
import type { ProcessSupervisor } from '../ports.js';
import type { CodexAccountObserver } from '../providers/codex-host.js';
import type { CodexRequest } from '../providers/codex-models.js';
import { ClaudeQuota, type ClaudeQueryObserver } from './claude-quota.js';
import { probeClaudeUsage } from './claude-usage-probe.js';
import { CodexQuota, readCodexQuota } from './codex-quota.js';
import { probeCodexQuota } from './codex-quota-probe.js';
import type { UsageLimitQuotas } from './usage-limits.js';

/** 常驻宿主上的读取口（`CodexHosts.onReadyHost`）。 */
export interface HostedCodexReads {
  onReadyHost<T>(
    read: (request: CodexRequest) => Promise<T>,
  ): Promise<{ readonly value: T; readonly origin: object } | undefined>;
}

export interface ExternalEngineQuotas {
  /** 交给 Claude 适配器的会话观察口。 */
  readonly claudeQueries: ClaudeQueryObserver;
  /** 交给 Codex 常驻宿主的账号观察口。 */
  readonly codexAccount: CodexAccountObserver;
  /** 该引擎各来源的快照；没有声明额度的引擎为空。 */
  read(engineId: string): Promise<readonly PluginSourceQuotaSnapshot[]>;
  /** 用量上限登记要的两项（`usage-limits.ts`）：只有能读出各窗口用量的 Codex 给。 */
  readonly usageLimitQuotas: UsageLimitQuotas;
}

export function createExternalEngineQuotas(options: {
  readonly supervisor: ProcessSupervisor;
  readonly env: Readonly<Record<string, string>>;
  /** 探测进程的启动目录（用户主目录）。 */
  readonly home: string;
  readonly now?: () => number;
  /** Codex 常驻宿主；缺省即总是走探测。 */
  readonly codexHosts?: HostedCodexReads;
}): ExternalEngineQuotas {
  const now = options.now ?? Date.now;
  const probe = (command: string) => ({
    supervisor: options.supervisor,
    env: options.env,
    command,
    cwd: options.home,
  });
  const claudeEngine = externalEngineOf('claude-cli')!;
  const claude = new ClaudeQuota({
    sourceId: claudeEngine.source.id,
    now,
    probe: () => probeClaudeUsage(probe(claudeEngine.command)),
  });
  const codexEngine = externalEngineOf('codex')!;
  const codex = new CodexQuota({
    sourceId: codexEngine.source.id,
    now,
    async read() {
      const hosted = await options.codexHosts?.onReadyHost(readCodexQuota);
      if (hosted !== undefined) {
        return { reading: hosted.value, origin: hosted.origin };
      }
      return { reading: await probeCodexQuota(probe(codexEngine.command)) };
    },
  });
  return Object.freeze({
    claudeQueries: claude,
    codexAccount: codex,
    async read(engineId: string) {
      if (engineId === claudeEngine.id) {
        return [await claude.snapshot()];
      }
      return engineId === codexEngine.id ? [await codex.snapshot()] : [];
    },
    usageLimitQuotas: {
      exhaustedResetsAt: (engineId: string) =>
        engineId === codexEngine.id ? codex.exhaustedResetsAt() : undefined,
      recoveredSince: (engineId: string, since: number) =>
        engineId === codexEngine.id && codex.recoveredSince(since),
    },
  });
}
