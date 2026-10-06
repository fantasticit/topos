import type { AgentRequest } from '@topos/core';
import type { AgentEvent, ReplyPayload, RunStatus, ToposError, Usage } from '@topos/core/protocol';

export interface PluginCliRunChannel {
  emit(event: AgentEvent): void;
  ask(request: AgentRequest): Promise<ReplyPayload>;
  readonly signal: AbortSignal;
}

export interface PluginCliTurnResult {
  readonly status: RunStatus;
  readonly usage: Usage;
  readonly error?: ToposError | undefined;
}

export interface PluginCliSession {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly modelName: string;
  readonly ledger: {
    readonly runsOpened: number;
    readonly runsReleased: number;
    readonly sessionsOpened: number;
    readonly workspacesOpened: number;
  };
  beginTurn(
    spec: {
      readonly runId: string;
      readonly prompt: string;
      readonly maxTurns?: number | undefined;
    },
    channel: PluginCliRunChannel,
  ): Promise<PluginCliTurnResult>;
  enqueue?(prompt: string): Promise<void>;
  renew(): string;
  useModel(modelName: string): void;
  listWorkspaces(): Promise<readonly string[]>;
  useWorkspace(workspaceId: string): Promise<void>;
  dispose(): void | Promise<void>;
}

export interface PluginCliSessionInvocation {
  readonly prompt: string | undefined;
  readonly json: boolean;
  readonly interactive: boolean | undefined;
  readonly maxTurns: number | undefined;
  readonly sessionId: string | undefined;
  openSession(): Promise<PluginCliSession>;
}

export interface PluginCliSessionHost {
  execute(invocation: PluginCliSessionInvocation): Promise<number>;
}
