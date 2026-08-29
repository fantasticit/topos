import { submitsComposerOnEnter, type ComposerSendShortcut } from './composer-shortcut.js';

export type AnswerEnterIntent = 'native' | 'submit' | 'line-break';

export function answerEnterIntent(
  shortcut: ComposerSendShortcut,
  event: Pick<
    KeyboardEvent,
    'ctrlKey' | 'isComposing' | 'key' | 'keyCode' | 'metaKey' | 'shiftKey'
  >,
): AnswerEnterIntent {
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.shiftKey) {
    return 'native';
  }
  if (submitsComposerOnEnter(shortcut, event)) {
    return 'submit';
  }
  return event.ctrlKey || event.metaKey ? 'line-break' : 'native';
}

export function insertAnswerLineBreak(field: HTMLTextAreaElement): string {
  field.setRangeText('\n', field.selectionStart, field.selectionEnd, 'end');
  return field.value;
}
