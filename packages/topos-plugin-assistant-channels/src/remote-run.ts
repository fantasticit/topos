import type { PlatformInputOutcome } from '@topos/plugin-node-api';

import { QUESTION_NOTICE_PREFIX } from './remote-interaction.js';
import type { Binding, ConnectorAttachment, InboxItem } from './types.js';
import type { RemoteInteractionNotice, RemoteInteractionProgress } from './remote-interaction.js';

export interface RemoteRunEnvelope {
  readonly type: string;
  readonly sessionId?: string | undefined;
  readonly phase?: string | undefined;
}

export interface RemoteRunResult {
  readonly text: string;
  readonly attachments: readonly ConnectorAttachment[];
  readonly suppressReply?: boolean;
}

export interface RemoteRunWait {
  readonly binding: Binding;
  readonly item: InboxItem;
  readonly run: { superseded: boolean };
  readonly priorSeen: boolean;
  readonly progress: RemoteInteractionProgress;
  readonly activeProgress: Map<string, RemoteInteractionProgress>;
  readonly notify: RemoteInteractionNotice;
  read(): Promise<PlatformInputOutcome>;
  inputText(): Promise<string>;
  submit(text: string): Promise<unknown>;
  subscribe(listener: (envelope: RemoteRunEnvelope) => void): () => void;
}

export function waitForRemoteRun(options: RemoteRunWait): Promise<RemoteRunResult> {
  const { binding, progress, activeProgress, notify } = options;
  return new Promise((resolve, reject) => {
    let unsubscribe = (): void => undefined;
    const finish = (callback: () => void): void => {
      progress.stop();
      activeProgress.delete(binding.sessionId);
      void notify.cancel?.(binding, QUESTION_NOTICE_PREFIX).catch(() => undefined);
      unsubscribe();
      callback();
    };
    unsubscribe = options.subscribe((envelope) => {
      if (
        envelope.type === 'status' &&
        envelope.sessionId === binding.sessionId &&
        envelope.phase === 'needs-input'
      ) {
        activeProgress.get(binding.sessionId)?.pause();
        return;
      }
      if (
        envelope.type !== 'status' ||
        envelope.sessionId !== binding.sessionId ||
        !['idle', 'error'].includes(envelope.phase ?? '')
      ) {
        return;
      }
      void options.read().then(
        (result) => settleRemoteRun(options.run, result, finish, resolve, reject),
        (error: unknown) => finish(() => reject(error)),
      );
    });
    if (options.priorSeen) {
      return;
    }
    void options
      .inputText()
      .then(options.submit)
      .catch((error: unknown) => finish(() => reject(error)));
  });
}

function settleRemoteRun(
  run: { superseded: boolean },
  result: PlatformInputOutcome,
  finish: (callback: () => void) => void,
  resolve: (result: RemoteRunResult) => void,
  reject: (error: Error) => void,
): void {
  if (run.superseded) {
    finish(() => resolve({ text: '', attachments: [], suppressReply: true }));
  } else if (result.settled) {
    finish(() => resolve({ text: result.text, attachments: result.attachments }));
  } else if (result.seen) {
    finish(() => reject(new Error('运行未正常结束。')));
  }
}
