import {
  submitsComposerOnEnter,
  type ComposerSendShortcut,
} from '@/features/preferences/model/index.js';

export type AnswerEnterIntent = 'native' | 'submit' | 'line-break';

export function answerEnterIntent(
  shortcut: ComposerSendShortcut,
  event: {
    readonly ctrlKey: boolean;
    readonly isComposing: boolean;
    readonly key: string;
    readonly keyCode: number;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
  },
): AnswerEnterIntent {
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.shiftKey) {
    return 'native';
  }
  if (submitsComposerOnEnter(shortcut, event)) {
    return 'submit';
  }
  return event.ctrlKey || event.metaKey ? 'line-break' : 'native';
}
