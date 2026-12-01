import type { ExternalProvider, ProcessSupervisor, ProviderAdapter } from './ports.js';
import { checkExecutionCompatibility } from './compatibility.js';
import { createClaudeAdapter } from './providers/claude.js';
import { createCodexAdapter } from './providers/codex.js';
import { createGeminiAdapter } from './providers/gemini.js';
import { createAntigravityAdapter } from './providers/antigravity.js';
import type { ClaudeQueryObserver } from './quota/claude-quota.js';
import type { CodexHosts } from './providers/codex-thread.js';

/**
 * 两个宿主共用的入口；每轮取当前程序能力，避免升级或替换程序后继续信任旧结果。
 * `claudeQueries`：Claude 引擎会话的 Query 开关与消息交给额度（P2-10），缺省即不观察。
 * `codexHosts`：Codex 常驻宿主（P2-6），由组合根传入以便列模型复用同一进程；缺省由适配器自建。
 */
export function createExternalAdapters(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  options: {
    readonly claudeQueries?: ClaudeQueryObserver;
    readonly codexHosts?: CodexHosts;
  } = {},
): Readonly<Record<ExternalProvider, ProviderAdapter>> {
  const checked = (adapter: ProviderAdapter): ProviderAdapter => ({
    ...adapter,
    async run(turn) {
      if (turn.signal.aborted) {
        return { status: 'cancelled' };
      }
      if (turn.profile.provider === 'antigravity' && turn.access && turn.access.level !== 'full') {
        // 权限不受支持时，仍由原适配器在任何进程启动前拒绝。
        return adapter.run(turn);
      }
      let detail: string | undefined;
      try {
        detail = await checkExecutionCompatibility(turn, supervisor, env);
      } catch (error) {
        if (turn.signal.aborted) {
          return { status: 'cancelled' };
        }
        throw error;
      }
      if (turn.signal.aborted) {
        return { status: 'cancelled' };
      }
      if (detail !== undefined) {
        throw new Error(detail);
      }
      return adapter.run(turn);
    },
  });
  return {
    claude: checked(
      createClaudeAdapter(
        supervisor,
        env,
        options.claudeQueries === undefined ? {} : { observer: options.claudeQueries },
      ),
    ),
    codex: createCodexAdapter(
      supervisor,
      env,
      options.codexHosts === undefined ? {} : { hosts: options.codexHosts },
    ),
    gemini: checked(createGeminiAdapter(supervisor, env)),
    antigravity: checked(createAntigravityAdapter(supervisor, env)),
  };
}

/** 运行时收场：关闭各适配器常驻的原生会话（在进程作用域关闭之前）。 */
export async function disposeExternalAdapters(
  adapters: Readonly<Record<ExternalProvider, ProviderAdapter>>,
): Promise<void> {
  await Promise.allSettled(Object.values(adapters).map((adapter) => adapter.dispose?.()));
}
