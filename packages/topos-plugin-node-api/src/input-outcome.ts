export * from './input-terminals.js';

export interface PlatformInputAttachment {
  readonly locator: string;
  readonly mediaType: string;
  readonly bytes?: number;
  readonly name?: string;
}

export interface PlatformInputUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

export interface PlatformInputEvent {
  readonly usage?: PlatformInputUsage;
  readonly type: string;
  readonly inputId?: string | undefined;
  readonly text?: string | undefined;
  readonly status?: string | undefined;
  readonly runId?: string;
  readonly at?: number;
  readonly interruptedBy?: string;
  readonly attachments?: readonly {
    readonly locator: string;
    readonly mediaType?: string | undefined;
    readonly bytes?: number | undefined;
    readonly name?: string | undefined;
  }[];
}

export interface PlatformInputOutcome {
  readonly usage?: PlatformInputUsage;
  readonly seen: boolean;
  readonly settled: boolean;
  readonly text: string;
  readonly attachments: readonly PlatformInputAttachment[];
  /** 原始终态；未结束或旧日志缺席时不推测。 */
  readonly status?: string;
  readonly runId?: string;
  readonly settledAt?: number;
  readonly interruptedBy?: string;
}

export function projectInputOutcome(
  events: readonly PlatformInputEvent[],
  inputId: string,
  options: { readonly failureText: string },
): PlatformInputOutcome {
  let seen = false;
  let settled = false;
  let text = '';
  const attachments = new Map<string, PlatformInputAttachment>();
  let terminal: Partial<PlatformInputOutcome> = {};
  for (const event of events) {
    if (event.type === 'user.message') {
      if (seen) {
        break;
      }
      seen = event.inputId === inputId;
    }
    if (!seen) {
      continue;
    }
    if (event.type === 'assistant.message' && event.text !== undefined) {
      text = event.text;
    }
    if (event.type === 'tool.result') {
      collectAttachments(attachments, event.attachments ?? []);
    }
    if (event.type === 'run.settled') {
      settled = true;
      terminal = {
        ...(event.status === undefined ? {} : { status: event.status }),
        ...(event.runId === undefined ? {} : { runId: event.runId }),
        ...(event.at === undefined ? {} : { settledAt: event.at }),
        ...(event.interruptedBy === undefined ? {} : { interruptedBy: event.interruptedBy }),
        ...(event.usage === undefined ? {} : { usage: event.usage }),
      };
      if (event.status !== 'ok') {
        text = options.failureText;
      }
      break;
    }
  }
  return { seen, settled, text, attachments: [...attachments.values()], ...terminal };
}

function collectAttachments(
  target: Map<string, PlatformInputAttachment>,
  attachments: NonNullable<PlatformInputEvent['attachments']>,
): void {
  for (const attachment of attachments) {
    if (attachment.mediaType !== undefined) {
      target.set(attachment.locator, {
        locator: attachment.locator,
        mediaType: attachment.mediaType,
        ...(attachment.bytes === undefined ? {} : { bytes: attachment.bytes }),
        ...(attachment.name === undefined ? {} : { name: attachment.name }),
      });
    }
  }
}
