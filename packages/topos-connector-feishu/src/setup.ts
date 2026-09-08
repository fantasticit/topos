import { clearLarkProfile } from './cleanup.js';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { ensureLark } from './install.js';
import { larkDirectory, larkIdentity, openLarkClient } from './client.js';
import { runLark } from './process.js';
import type { McpServerDraft, McpServerConfig } from '@topos/plugin-mcp';

export interface LarkSetupState {
  id: string;
  phase:
    'installing' | 'creating-app' | 'authorizing' | 'checking' | 'ready' | 'failed' | 'cancelled';
  url?: string;
  error?: string;
  account?: string;
}
interface Attempt {
  state: LarkSetupState;
  abort: AbortController;
  done: Promise<void>;
  committing?: boolean;
}
export class LarkSetup {
  private attempt?: Attempt;
  constructor(
    private readonly root: string,
    private readonly save: (
      draft: McpServerDraft,
      signal: AbortSignal,
      commit: () => void,
    ) => Promise<void>,
  ) {}
  status(): LarkSetupState | undefined {
    return this.attempt ? { ...this.attempt.state } : undefined;
  }
  async cancel(id: string): Promise<void> {
    const current = this.attempt;
    if (!current || current.state.id !== id || current.state.phase === 'ready') {
      return;
    }
    if (current.committing) {
      await current.done;
      return;
    }
    current.abort.abort();
    current.state = { id, phase: 'cancelled' };
    await current.done;
    await clearLarkProfile(this.root, id).catch(() => {
      current.state = {
        ...current.state,
        error: '连接已取消，部分本地授权记录未能清理，请重试连接或联系管理员。',
      };
    });
  }
  stop(): void {
    const current = this.attempt;
    if (current && current.state.phase !== 'ready' && !current.committing) {
      current.abort.abort();
      current.state = { id: current.state.id, phase: 'cancelled' };
    }
  }
  async start(): Promise<LarkSetupState> {
    if (this.attempt) {
      await this.cancel(this.attempt.state.id);
    }
    const id = randomUUID();
    const attempt: Attempt = {
      state: { id, phase: 'installing' },
      abort: new AbortController(),
      done: Promise.resolve(),
    };
    this.attempt = attempt;
    attempt.done = this.run(attempt).catch(async (error: unknown) => {
      if (!attempt.abort.signal.aborted) {
        attempt.state = {
          id,
          phase: 'failed',
          error: error instanceof Error ? error.message : '飞书连接失败，请重试。',
        };
      }
      await clearLarkProfile(this.root, id).catch(() => {
        attempt.state = {
          ...attempt.state,
          error: '连接未完成，部分本地授权记录未能清理，请重试连接。',
        };
      });
    });
    return { ...attempt.state };
  }
  private async run(attempt: Attempt): Promise<void> {
    const { signal } = attempt.abort;
    const id = attempt.state.id;
    const binary = await ensureLark(this.root, signal);
    const directory = larkDirectory(this.root, id);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const publish = (phase: LarkSetupState['phase']) => {
      signal.throwIfAborted();
      attempt.state = { id, phase };
    };
    let pending = '';
    const onOutput = (chunk: string) => {
      if (signal.aborted) {
        return;
      }
      pending = (pending + chunk).slice(-8192);
      for (const match of pending.matchAll(/https:\/\/[^\s"<>\\]+/gu)) {
        const url = safeLarkUrl(match[0]);
        if (url) {
          attempt.state = { ...attempt.state, url };
        }
      }
    };
    publish('creating-app');
    await runLark(['config', 'init', '--new', '--brand', 'feishu', '--lang', 'zh'], {
      binary,
      directory,
      signal,
      timeout: 900_000,
      onOutput,
    });
    pending = '';
    publish('authorizing');
    await runLark(['auth', 'login', '--recommend', '--json'], {
      binary,
      directory,
      signal,
      timeout: 900_000,
      onOutput,
    });
    publish('checking');
    const identity = await larkIdentity(binary, directory, signal);
    const config: McpServerConfig = {
      id: 'managed-feishu-cli',
      name: '飞书连接器',
      transport: 'stdio',
      command: 'topos-managed:feishu-cli',
      enabled: false,
      toolApproval: 'ask',
      env: {
        TOPOS_LARK_PROFILE: { source: 'literal', value: id },
        TOPOS_LARK_IDENTITY: { source: 'literal', value: identity.id },
      },
    };
    const client = await openLarkClient(this.root, config, { workspaceRoot: directory, signal });
    try {
      await client.listTools();
    } finally {
      await client.close();
    }
    signal.throwIfAborted();
    const draft: McpServerDraft = {
      ...config,
      env: {
        TOPOS_LARK_PROFILE: { operation: 'replace', value: { source: 'literal', value: id } },
        TOPOS_LARK_IDENTITY: {
          operation: 'replace',
          value: { source: 'literal', value: identity.id },
        },
      },
    };
    await this.save(draft, signal, () => {
      signal.throwIfAborted();
      attempt.committing = true;
    });
    signal.throwIfAborted();
    attempt.state = { id, phase: 'ready', account: identity.name };
  }
}
export function safeLarkUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' &&
      ['open.feishu.cn', 'accounts.feishu.cn'].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      (url.pathname === '/page/cli' || url.pathname.includes('/oauth/'))
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}
