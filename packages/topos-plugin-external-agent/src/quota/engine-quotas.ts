/**
 * 用户运行时里每个引擎一份额度（目前只有 Claude Code，P2-10）。与引擎会话共用同一个运行时进程
 * 监督口：会话的 Query 经 `observer` 报进来，探测进程也经它起。
 */
import type { PluginSourceQuotaSnapshot } from '@topos/plugin-contract';

import { externalEngineOf } from '../engine/engines.js';
import type { ProcessSupervisor } from '../ports.js';
import { ClaudeQuota, type ClaudeQueryObserver } from './claude-quota.js';
import { probeClaudeUsage } from './claude-usage-probe.js';

export interface ExternalEngineQuotas {
  /** 交给 Claude 适配器的会话观察口。 */
  readonly claudeQueries: ClaudeQueryObserver;
  /** 该引擎各来源的快照；没有声明额度的引擎为空。 */
  read(engineId: string): Promise<readonly PluginSourceQuotaSnapshot[]>;
}

export function createExternalEngineQuotas(options: {
  readonly supervisor: ProcessSupervisor;
  readonly env: Readonly<Record<string, string>>;
  /** 探测进程的启动目录（用户主目录）。 */
  readonly home: string;
  readonly now?: () => number;
}): ExternalEngineQuotas {
  const engine = externalEngineOf('claude-cli')!;
  const claude = new ClaudeQuota({
    sourceId: engine.source.id,
    now: options.now ?? Date.now,
    probe: () =>
      probeClaudeUsage({
        supervisor: options.supervisor,
        env: options.env,
        command: engine.command,
        cwd: options.home,
      }),
  });
  return Object.freeze({
    claudeQueries: claude,
    async read(engineId: string) {
      return engineId === engine.id ? [await claude.snapshot()] : [];
    },
  });
}
