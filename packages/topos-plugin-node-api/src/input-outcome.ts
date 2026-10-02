export interface PlatformInputAttachment {
  readonly locator: string;
  readonly mediaType: string;
  readonly bytes?: number;
  readonly name?: string;
}

export interface PlatformInputEvent {
  readonly type: string;
  readonly inputId?: string | undefined;
  readonly text?: string | undefined;
  readonly status?: string | undefined;
  readonly attachments?: readonly {
    readonly locator: string;
    readonly mediaType?: string | undefined;
    readonly bytes?: number | undefined;
    readonly name?: string | undefined;
  }[];
}

export interface PlatformInputOutcome {
  readonly seen: boolean;
  readonly settled: boolean;
  readonly text: string;
  readonly attachments: readonly PlatformInputAttachment[];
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
      if (event.status !== 'ok') {
        text = options.failureText;
      }
      break;
    }
  }
  return { seen, settled, text, attachments: [...attachments.values()] };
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
