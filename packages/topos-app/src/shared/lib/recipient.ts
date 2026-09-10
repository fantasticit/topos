import { parseMentions, type Mention } from './mention.js';

export interface ComposerRecipient {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly aliases?: readonly string[];
}
export interface ComposerRecipients {
  readonly status?: 'loading' | 'ready' | 'failed';
  readonly projectLocked?: boolean;
  readonly initial?: ComposerRecipient | undefined;
  readonly options: readonly ComposerRecipient[];
  readonly project: string;
  readonly onProjectChange: (project: string) => void;
  readonly onOpen: () => void;
  readonly onConfigure: () => void;
}

export function recipientOf(text: string): Mention | undefined {
  const first = parseMentions(text)[0];
  return first?.mention.kind === 'agent' && text.slice(0, first.start).trim() === ''
    ? first.mention
    : undefined;
}

export function recipientBody(text: string): string {
  const first = parseMentions(text)[0];
  return recipientOf(text) === undefined ? text : text.slice(first!.end).trim();
}

export function matchingRecipients(options: readonly ComposerRecipient[], needle: string) {
  const query = needle.toLocaleLowerCase();
  return options.filter((option) =>
    [option.id, option.label, ...(option.aliases ?? [])].some((value) =>
      value.toLocaleLowerCase().includes(query),
    ),
  );
}

export function recipientChoices(port: ComposerRecipients | undefined, needle?: string) {
  return matchingRecipients(port?.options ?? [], needle ?? '');
}

export function recipientBlockedReason(reason: string | undefined, recipient: Mention | undefined) {
  return recipient === undefined ? reason : undefined;
}
