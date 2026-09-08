import { clearMeetingProfile } from './client.js';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { ensureMeeting } from './install.js';
import { meetingDirectory, meetingIdentity, openMeetingClient } from './client.js';
import { runMeeting } from './process.js';
import type { McpServerDraft, McpServerConfig } from '@topos/plugin-mcp';

export interface MeetingSetupState {
  id: string;
  phase: 'installing' | 'authorizing' | 'checking' | 'ready' | 'failed' | 'cancelled';
  url?: string;
  error?: string;
  account?: string;
}
interface Attempt {
  state: MeetingSetupState;
  abort: AbortController;
  done: Promise<void>;
  committing?: boolean;
}
export class MeetingSetup {
  private attempt?: Attempt;
  constructor(
    private readonly root: string,
    private readonly save: (
      draft: McpServerDraft,
      signal: AbortSignal,
      commit: () => void,
    ) => Promise<void>,
  ) {}
  status(): MeetingSetupState | undefined {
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
    await clearMeetingProfile(this.root, id).catch(() => {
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
  async start(): Promise<MeetingSetupState> {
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
          error: error instanceof Error ? error.message : '腾讯会议连接失败，请重试。',
        };
      }
      await clearMeetingProfile(this.root, id).catch(() => {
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
    const binary = await ensureMeeting(this.root, signal);
    const directory = meetingDirectory(this.root, id);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const publish = (phase: MeetingSetupState['phase']) => {
      signal.throwIfAborted();
      attempt.state = { id, phase };
    };
    let pending = '';
    const onOutput = (chunk: string) => {
      if (signal.aborted) {
        return;
      }
      pending = (pending + chunk).slice(-8192);
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        const raw = /authorize url: (https:\/\/\S+)/u.exec(line)?.[1];
        const url = raw ? safeMeetingUrl(raw) : undefined;
        if (url) {
          attempt.state = { ...attempt.state, url };
        }
      }
    };
    publish('authorizing');
    await runMeeting(['auth', 'login', '--no-browser'], {
      binary,
      directory,
      signal,
      timeout: 360_000,
      onOutput,
    });
    publish('checking');
    const identity = await meetingIdentity(binary, directory, signal);
    const config: McpServerConfig = {
      id: 'managed-tencent-meeting',
      name: '腾讯会议连接器',
      transport: 'stdio',
      command: 'topos-managed:tencent-meeting',
      enabled: false,
      toolApproval: 'ask',
      env: {
        TOPOS_MEETING_PROFILE: { source: 'literal', value: id },
        TOPOS_MEETING_IDENTITY: { source: 'literal', value: identity.id },
      },
    };
    const client = await openMeetingClient(this.root, config, { workspaceRoot: directory, signal });
    try {
      await client.listTools();
    } finally {
      await client.close();
    }
    signal.throwIfAborted();
    const draft: McpServerDraft = {
      ...config,
      env: {
        TOPOS_MEETING_PROFILE: { operation: 'replace', value: { source: 'literal', value: id } },
        TOPOS_MEETING_IDENTITY: {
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
export function safeMeetingUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' &&
      url.hostname === 'meeting.tencent.com' &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.pathname === '/marketplace/tencentmeeting-cli-auth.html' &&
      Boolean(url.searchParams.get('code'))
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}
