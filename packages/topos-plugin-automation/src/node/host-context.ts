import type { ProcessContext, UnattendedPreapproval } from '@topos/core';
import type { SummonRef } from '@topos/core/protocol';
/** 运行时提供的通用执行和通知能力，插件不依赖桌面宿主类型。 */
export interface AutomationHost {
  readonly process: ProcessContext;
  readonly userId: string;
  createSession(id: string, workspace: string): Promise<unknown>;
  submit(
    session: string,
    text: string,
    mode: 'read-only' | 'workspace-write',
    model?: string,
    approval?: UnattendedPreapproval,
    inputId?: string,
  ): Promise<unknown>;
  readonly platform: {
    selectSummon(workspace: string, session: string, summon: SummonRef): Promise<void>;
    inputOutcome(
      workspace: string,
      session: string,
      input: string,
    ): Promise<{ settled: boolean; text: string }>;
    notifications(): {
      list(): Promise<{
        connections: readonly { id: string; provider: string }[];
        bindings: readonly { id: string; connectionId: string }[];
        catalog: readonly { id: string }[];
      }>;
      engine: {
        flush(): Promise<unknown>;
        queueDelivery(binding: string, text: string, input: string): Promise<unknown>;
      };
    };
  };
}
export type RunStatusEnvelope =
  | {
      readonly type: 'status';
      readonly sessionId: string;
      readonly phase: string;
      readonly reason?: string;
    }
  | {
      readonly type: Exclude<string, 'status'>;
      readonly sessionId?: string;
      readonly phase?: string;
      readonly reason?: string;
    };

export type AutomationOwner = Pick<AutomationHost, 'process' | 'userId'>;
